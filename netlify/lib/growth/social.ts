/**
 * Reads my LinkedIn and X numbers, so I don't have to type them in.
 *
 *   LinkedIn   only lets registered companies read a person's numbers. Zernio is one, so I let it read
 *              mine, and ask Zernio with ZERNIO_API_KEY. The site's link connects it to read, not to post.
 *              Its v1 addresses, used here, are supported until March 7, 2027.
 *   X          sells its numbers by the piece, so they're read once a day, with X_API_TOKEN.
 */
import { SITE, X_NAME } from "../../../src/config.ts";
import { DAY, daysAgo } from "../days.ts";
import { Fixable } from "../fixable.ts";
import { readKey } from "../keys.ts";
import type { Site } from "../storage/store.ts";
import {
  type Days,
  type Found,
  idOf,
  openGrowth,
  type Results,
  type Share,
  type Source,
} from "./growth.ts";

const TIMEOUT = 10_000;
/** LinkedIn can still correct the last few days, so they're asked for again each time. */
const LATE_DAYS = 10;
const FIRST_DAYS = 364;
/** X charges half a cent for each post and a cent for the account, so this is at most 6 cents a day. */
const X_POSTS = 10;
const X_POST_DAYS = 30;

async function askZernio<T>(path: string, query: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`https://zernio.com/api/v1/${path}?${new URLSearchParams(query)}`, {
    headers: { authorization: `Bearer ${readKey("ZERNIO_API_KEY")}` },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (response.ok) return response.json();
  if (response.status === 401) throw new Fixable("Zernio didn’t accept ZERNIO_API_KEY.");
  if (response.status === 402) throw new Fixable("Zernio says this needs a paid plan.");
  if (response.status === 403) throw new Fixable("Zernio can’t read that. Connect LinkedIn again.");
  throw new Error(`Zernio answered ${response.status} for ${path}`);
}

/** Where I let Zernio read my LinkedIn numbers. Afterwards LinkedIn sends me back to the growth page. */
export async function linkedInConnectUrl() {
  if (!process.env.ZERNIO_API_KEY) throw new Fixable("Set ZERNIO_API_KEY in Netlify first.");
  const { profiles } = await askZernio<{ profiles: { _id: string }[] }>("profiles");
  if (!profiles.length) throw new Fixable("Zernio has no profile yet. Make one there first.");
  const { authUrl } = await askZernio<{ authUrl: string }>("connect/linkedin", {
    profileId: profiles[0]._id,
    scopes: "read", // Zernio then refuses to post, reply or send anything
    redirect_url: `${SITE}/studio/growth/`,
  });
  const { protocol, hostname } = new URL(authUrl);
  if (protocol !== "https:" || !/(^|\.)(linkedin|zernio)\.com$/.test(hostname)) {
    throw new Fixable("Zernio gave an address that isn’t LinkedIn’s, so I didn’t open it.");
  }
  return authUrl;
}

interface Account {
  _id: string;
  platform: string;
  isActive: boolean;
  needsReconnection?: boolean;
  /** What it was connected for. Null means everything, which includes posting. */
  scopeAreas?: string[] | null;
  followersCount?: number;
  followersLastUpdated?: string;
}

/** Zernio refuses to write with a connection that has only these. */
const READ_ONLY = ["read", "analytics", "comments_read", "messaging_read"];
const canOnlyRead = ({ scopeAreas }: Account) =>
  scopeAreas === undefined || // it didn't say, so there's nothing to warn about
  (scopeAreas !== null &&
    scopeAreas.every((area) => READ_ONLY.includes(area)) &&
    scopeAreas.some((area) => area.startsWith("read") || area.endsWith("_read")));

/** Null when it isn't set up. */
export async function readLinkedIn({ numbers: known, isAutomatic }: Source): Promise<Found | null> {
  if (!process.env.ZERNIO_API_KEY) return null;
  const { accounts } = await askZernio<{ accounts: Account[] }>("accounts");
  const mine = accounts.find(({ platform }) => platform === "linkedin");
  if (!mine) throw new Fixable("Connect LinkedIn, so its numbers can be read.");
  if (!mine.isActive || mine.needsReconnection) throw new Fixable("Connect LinkedIn again.");

  const first = daysAgo(FIRST_DAYS);
  // Until a check has worked, what's there is from an export, and there may be more before it.
  const since = (what: string) => {
    const last =
      isAutomatic &&
      Object.keys(known[what] ?? {})
        .sort()
        .at(-1);
    const again = last ? daysAgo(LATE_DAYS, Date.parse(last)) : first;
    return again > first ? again : first;
  };
  type Daily = { date: string; count: number }[];
  const askDaily = (metrics: string, fromDate: string) =>
    askZernio<{ analytics?: Record<string, Daily | undefined> }>(
      `accounts/${mine._id}/linkedin-aggregate-analytics`,
      { aggregation: "DAILY", metrics, fromDate },
    );

  // None of them failing holds back the others.
  const [followers, impressions, answers] = await Promise.allSettled([
    askZernio<{ stats?: Record<string, { date: string; followers: number }[]> }>(
      "accounts/follower-stats",
      { accountIds: mine._id, fromDate: first },
    ),
    askDaily("IMPRESSION", since("impressions")),
    askDaily("REACTION,COMMENT,RESHARE", since("reactions")),
  ]);
  const numbers: Source["numbers"] = {};
  if (followers.status === "fulfilled") {
    const history = followers.value.stats?.[mine._id] ?? [];
    numbers.followers = byDay(history.map(({ date, followers }) => [date, followers]));
    const { followersCount, followersLastUpdated } = mine;
    // A new connection can have a count before it has a history.
    if (!history.length && followersCount !== undefined && followersLastUpdated) {
      numbers.followers = byDay([[followersLastUpdated, followersCount]]);
    }
  }
  if (impressions.status === "fulfilled") {
    const daily = impressions.value.analytics?.impressions ?? [];
    numbers.impressions = byDay(daily.map(({ date, count }) => [date, count]));
  }
  if (answers.status === "fulfilled") {
    const { reactions, comments, shares } = answers.value.analytics ?? {};
    for (const [what, daily] of Object.entries({ reactions, comments, reposts: shares })) {
      if (daily) numbers[what] = byDay(daily.map(({ date, count }) => [date, count]));
    }
  }
  const failed = Object.entries({ followers, impressions, "reactions and comments": answers })
    .filter(([, { status }]) => status === "rejected")
    .map(([missing, result]) => ({ missing, reason: (result as PromiseRejectedResult).reason }));
  if (failed.length === 3) throw failed[0].reason;
  for (const { reason } of failed) console.error("Couldn't read all of LinkedIn:", reason);
  if (mine.scopeAreas === undefined) {
    console.warn("Zernio didn't say what LinkedIn was connected for.");
  }
  if (!canOnlyRead(mine)) {
    return {
      numbers,
      problem:
        "This connection can also post for you. To stop that, disconnect LinkedIn in Zernio, then connect it here again.",
    };
  }
  if (!failed.length) return { numbers };
  const [{ missing, reason }] = failed;
  const why = reason instanceof Fixable ? reason.message : "I’ll try again.";
  return { numbers, problem: `LinkedIn’s ${missing} didn’t arrive. ${why}` };
}

const byDay = (counts: [string, number][]): Days =>
  Object.fromEntries(counts.map(([date, count]) => [date.slice(0, 10), count]));

/** X writes these signs this way. The last one has to be last, or "&amp;lt;" would change twice. */
const ESCAPED = { "&lt;": "<", "&gt;": ">", "&amp;": "&" };

interface Tweet {
  id: string;
  text: string;
  created_at: string;
  entities?: { urls?: { expanded_url?: string }[] };
  public_metrics: Record<
    "impression_count" | "like_count" | "reply_count" | "retweet_count" | "quote_count",
    number
  >;
}

/** Null when it isn't set up, or today's numbers are already paid for. My posts are saved as well. */
export async function readX(site: Site, { readAt }: Source): Promise<Found | null> {
  const token = readKey("X_API_TOKEN");
  const today = daysAgo(0);
  if (!token || !X_NAME || readAt?.startsWith(today)) return null;

  async function ask<T>(path: string, query: Record<string, string>): Promise<T> {
    const response = await fetch(
      `https://api.x.com/2/users/${path}?${new URLSearchParams(query)}`,
      {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT),
      },
    );
    if (response.ok) return response.json();
    if (response.status === 401) throw new Fixable("X didn’t accept X_API_TOKEN.");
    if (response.status === 402) throw new Fixable("Your X API credit has run out.");
    throw new Error(`X answered ${response.status} for users/${path}`);
  }

  const { data: me } = await ask<{
    data: { id: string; public_metrics: { followers_count: number } };
  }>(`by/username/${X_NAME}`, { "user.fields": "public_metrics" });
  const numbers = { followers: { [today]: me.public_metrics.followers_count } };

  try {
    const { data: posts = [] } = await ask<{ data?: Tweet[] }>(`${me.id}/tweets`, {
      max_results: String(X_POSTS),
      exclude: "retweets,replies",
      start_time: new Date(Date.now() - X_POST_DAYS * DAY).toISOString().replace(/\.\d+/, ""),
      "tweet.fields": "created_at,public_metrics,entities",
    });
    const growth = openGrowth(site);
    // What I wrote about a post myself stays.
    const mine = new Set((await growth.listShares()).map(({ id }) => id));
    await growth.addShares(posts.map((post) => toShare(post, mine)));
    // X only says how each post did until now. The totals, saved every day, show when that grew.
    const all = (await growth.listShares()).filter(({ network }) => network === "X");
    const add = (what: keyof Results) => ({
      [today]: all.reduce((total, { results }) => total + (results[what] ?? 0), 0),
    });
    return {
      numbers: {
        ...numbers,
        "impressions so far": add("impressions"),
        "reactions so far": add("reactions"),
        "comments so far": add("comments"),
        "reposts so far": add("reposts"),
      },
    };
  } catch (error) {
    console.error("Couldn't read my posts on X:", error);
    return { numbers, problem: "X gave me your followers, but not your posts." };
  }

  function toShare(
    { id, text, created_at, entities, public_metrics: count }: Tweet,
    mine: Set<string>,
  ) {
    const url = `https://x.com/${X_NAME}/status/${id}`;
    const results = {
      impressions: count.impression_count,
      reactions: count.like_count,
      comments: count.reply_count,
      reposts: count.retweet_count + count.quote_count,
    };
    const share: Share = { url, day: created_at.slice(0, 10), results };
    if (mine.has(idOf(url))) return share;
    const about = Object.entries(ESCAPED)
      .reduce((words, [from, to]) => words.replaceAll(from, to), text)
      .replace(/https:\/\/t\.co\/\w+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const page = entities?.urls
      ?.map(({ expanded_url }) => expanded_url ?? "")
      .find((link) => link.startsWith(`${SITE}/`));
    return {
      ...share,
      ...(about && { about: about.length > 80 ? `${about.slice(0, 79)}…` : about }),
      ...(page && { page: new URL(page).pathname }),
    };
  }
}
