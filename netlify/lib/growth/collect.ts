/**
 * Checks the numbers that other services let me read for free, and saves today's.
 *
 *   GitHub           followers, stars and forks. With GITHUB_STATS_TOKEN, also views and clones,
 *                    which GitHub itself forgets after 14 days
 *   Google Search    how often each page was shown and clicked, with GOOGLE_SEARCH_KEY
 *   LinkedIn and X   in lib/growth/social.ts
 *   Email            how many people asked for new posts
 */
import { importPKCS8, SignJWT } from "jose";
import { GITHUB } from "../../../src/config.ts";
import type { Site } from "../accounts/auth.ts";
import {
  type Days,
  type Found,
  openGrowth,
  Problem,
  readKey,
  type Source,
  type SourceName,
} from "./growth.ts";
import { openRemembered } from "../stats/remembered.ts";
import { readLinkedIn, readX } from "./social.ts";

const MAX_REPOS = 30;
/** Google fills in the last few days late, so they're asked for again each time. */
const LATE_DAYS = 10;
/** The first check goes back as far as Google keeps. */
const FIRST_SEARCH_DAYS = 480;
const TIMEOUT = 10_000;
const DAY = 86_400_000;

type Numbers = Source["numbers"];

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const daysAgo = (days: number) => dayOf(Date.now() - days * DAY);

/** One source failing doesn't stop the others. */
export async function collect(site: Site) {
  const growth = openGrowth(site);
  const sources = await growth.readSources();

  const check = async (name: SourceName, read: () => Promise<Found | null>) => {
    try {
      const found = await read();
      if (found) await growth.save(name, found.numbers, found.problem);
    } catch (error) {
      console.error(`Couldn't check ${name}:`, error);
      const why = error instanceof Problem ? error.message : "It didn’t answer. I’ll try again.";
      await growth.saveProblem(name, why);
    }
  };

  await Promise.all([
    check("github", () => readGitHub(sources.github)),
    check("search", () => readSearch(sources.search)),
    check("linkedin", () => readLinkedIn(sources.linkedin)),
    check("x", () => readX(site, sources.x)),
    check("email", async () => {
      const { length } = await openRemembered(site).listSubscribers();
      return { numbers: { subscribers: { [daysAgo(0)]: length } } };
    }),
  ]);
}

interface Repo {
  name: string;
  fork: boolean;
  private: boolean;
  stargazers_count: number;
  forks_count: number;
}

async function readGitHub({ numbers: known }: Source): Promise<Found> {
  const user = new URL(GITHUB).pathname.slice(1);
  const today = daysAgo(0);
  let problem: string | undefined;
  let token: string | undefined;
  try {
    token = readKey("GITHUB_STATS_TOKEN");
  } catch (error) {
    problem = (error as Problem).message; // the rest doesn't need it
  }

  async function ask<T>(path: string, accept = "application/vnd.github+json"): Promise<T> {
    const used = token;
    const response = await fetch(`https://api.github.com/${path}`, {
      headers: { accept, ...(used && { authorization: `Bearer ${used}` }) },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (response.ok) return response.json();
    if (response.status === 401 && token) {
      // Only views and clones need it, so the rest is read without.
      problem = "GitHub didn’t accept GITHUB_STATS_TOKEN. It may have expired.";
      token = undefined;
    }
    if (response.status === 401 && used) return ask(path, accept);
    // Without a token, everyone on the same Netlify address shares 60 requests an hour.
    if (response.status === 403 || response.status === 429) {
      throw new Problem("GitHub was too busy, or the token can’t read that. I’ll try again.");
    }
    throw new Error(`GitHub answered ${response.status} for ${path}`);
  }

  const [{ followers }, all] = await Promise.all([
    ask<{ followers: number }>(`users/${user}`),
    ask<Repo[]>(`users/${user}/repos?type=owner&sort=pushed&per_page=100`),
  ]);
  const repos = all.filter((repo) => !repo.fork && !repo.private).slice(0, MAX_REPOS);

  const numbers: Numbers = { followers: { [today]: followers } };
  await Promise.all(
    repos.map(async ({ name, stargazers_count: stars, forks_count: forks }) => {
      // The past starts at zero, so without a zero it hasn't been filled in yet.
      const needsPast = stars && !Object.values(known[`${name}/stars`] ?? {}).includes(0);
      const past = needsPast ? await pastStars(name).catch(() => ({})) : {};
      numbers[`${name}/stars`] = { ...past, [today]: stars };
      numbers[`${name}/forks`] = { [today]: forks };
      if (!token) return;

      // Today isn't over, so its numbers are replaced by the next check.
      const traffic = async (what: "views" | "clones") => {
        type Traffic = Record<string, { timestamp: string; count: number }[]>;
        const answer = await ask<Traffic>(`repos/${user}/${name}/traffic/${what}`);
        numbers[`${name}/${what}`] = Object.fromEntries(
          answer[what].map(({ timestamp, count }) => [timestamp.slice(0, 10), count]),
        );
      };
      await Promise.all([traffic("views"), traffic("clones")]).catch((error) => {
        console.error(`Couldn't read the traffic of ${name}:`, error);
        problem ??=
          "GitHub didn’t give me the views and clones of every repository. I’ll try again.";
      });
    }),
  );
  return { numbers, problem };

  /** GitHub says when each star was given, so the past can be filled in, apart from stars taken back. */
  async function pastStars(name: string) {
    const days: Days = {};
    let total = 0;
    for (let page = 1; page <= 10; page++) {
      const stars = await ask<{ starred_at: string }[]>(
        `repos/${user}/${name}/stargazers?per_page=100&page=${page}`,
        "application/vnd.github.star+json",
      );
      if (page === 1 && stars.length) days[dayOf(Date.parse(stars[0].starred_at) - DAY)] = 0;
      for (const { starred_at } of stars) days[starred_at.slice(0, 10)] = ++total;
      if (stars.length < 100) break;
    }
    return days;
  }
}

/** Null when it isn't set up. */
async function readSearch({ numbers: known }: Source): Promise<Found | null> {
  const key = process.env.GOOGLE_SEARCH_KEY;
  if (!key) return null;
  const authorization = `Bearer ${await searchToken(key)}`;

  async function ask<T>(path: string, body?: object): Promise<T> {
    const response = await fetch(`https://www.googleapis.com/webmasters/v3/sites${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization, "content-type": "application/json" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) throw new Error(`Google Search answered ${response.status}`);
    return response.json();
  }

  const { siteEntry = [] } = await ask<{ siteEntry?: { siteUrl: string }[] }>("");
  const host = new URL(process.env.URL ?? "http://localhost").hostname;
  const property = siteEntry
    .map(({ siteUrl }) => siteUrl)
    .find((url) =>
      url.startsWith("sc-domain:")
        ? `.${host}`.endsWith(`.${url.slice("sc-domain:".length)}`)
        : new URL(url).hostname === host,
    );
  if (!property) {
    throw new Problem("The key works, but Search Console hasn’t given it access to this site.");
  }

  // Starts before the last saved day, however long ago that was, so that no day goes unasked. A day
  // that Google leaves out of its answer really is zero.
  const last = Object.keys(known.impressions ?? {})
    .sort()
    .at(-1);
  const first = daysAgo(FIRST_SEARCH_DAYS);
  const again = last ? dayOf(Date.parse(last) - LATE_DAYS * DAY) : first;
  const startDate = again > first ? again : first;
  const query = (dimensions: string[]) =>
    ask<{ rows?: { keys: string[]; clicks: number; impressions: number }[] }>(
      `/${encodeURIComponent(property)}/searchAnalytics/query`,
      { startDate, endDate: daysAgo(0), dimensions, rowLimit: 25_000 },
    );
  // Asked twice, because a search that shows two of my pages counts once for the site.
  const [site, pages] = await Promise.all([query(["date"]), query(["date", "page"])]);

  const numbers: Numbers = { impressions: {}, clicks: {} };
  const add = (what: string, day: string, count: number) => {
    const days = (numbers[what] ??= {});
    days[day] = (days[day] ?? 0) + count;
  };
  for (const { keys, clicks, impressions } of site.rows ?? []) {
    add("impressions", keys[0], impressions);
    add("clicks", keys[0], clicks);
  }
  for (const { keys, clicks, impressions } of pages.rows ?? []) {
    const { pathname } = new URL(keys[1]);
    add(`${pathname} impressions`, keys[0], impressions);
    add(`${pathname} clicks`, keys[0], clicks);
  }
  return { numbers };
}

/** Swaps the service account's key for a token that can only read Search Console, for an hour. */
async function searchToken(key: string) {
  const audience = "https://oauth2.googleapis.com/token";
  let assertion: string;
  try {
    const { client_email, private_key } = JSON.parse(key);
    assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/webmasters.readonly" })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(client_email)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(await importPKCS8(private_key, "RS256"));
  } catch {
    throw new Problem("GOOGLE_SEARCH_KEY should be the whole JSON file that Google gave you.");
  }
  const response = await fetch(audience, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) throw new Problem("Google didn’t accept GOOGLE_SEARCH_KEY.");
  const { access_token } = await response.json();
  return access_token as string;
}
