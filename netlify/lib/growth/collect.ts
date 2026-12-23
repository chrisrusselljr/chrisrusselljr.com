/**
 * Checks the numbers that other services let me read for free, and saves today's.
 *
 *   GitHub           followers, stars and forks. With GITHUB_STATS_TOKEN, also views and clones,
 *                    which GitHub itself forgets after 14 days
 *   Google Search    how often each page was shown and clicked, in lib/growth/search.ts
 *   LinkedIn and X   in lib/growth/social.ts
 *   Email            how many people asked for new posts
 */
import { GITHUB } from "../../../src/config.ts";
import { DAY, dayOf, daysAgo } from "../days.ts";
import { Fixable } from "../fixable.ts";
import { openGitHub } from "../github.ts";
import { openRemembered } from "../stats/remembered.ts";
import type { Site } from "../storage/store.ts";
import { type Days, type Found, openGrowth, type Source, type SourceName } from "./growth.ts";
import { readSearch } from "./search.ts";
import { readLinkedIn, readX } from "./social.ts";

const MAX_REPOS = 30;

type Numbers = Source["numbers"];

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
      const why = error instanceof Fixable ? error.message : "It didn’t answer. I’ll try again.";
      await growth.saveProblem(name, why);
    }
  };

  await Promise.all([
    check("github", () => readGitHub(sources.github)),
    check("search", () => readSearch(site, sources.search)),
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
  const { ask, hasToken, tokenProblem } = openGitHub();
  let problem: string | undefined;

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
      if (!hasToken()) return;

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
        problem = "GitHub didn’t give me the views and clones of every repository. I’ll try again.";
      });
    }),
  );
  return { numbers, problem: tokenProblem() ?? problem };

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
