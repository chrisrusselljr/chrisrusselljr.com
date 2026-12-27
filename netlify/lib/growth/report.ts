/** Puts the site's own counts beside the numbers from elsewhere, for the growth page and for Claude. */
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { DAY, dayOf } from "../days.ts";
import { openBlog } from "../posts/posts.ts";
import { describeFollowing } from "../progress/following.ts";
import { daysFor, describeProgressForApp } from "../progress/progress.ts";
import { openRemembered } from "../stats/remembered.ts";
import { openStats, sum, type Tally, type Totals } from "../stats/stats.ts";
import { type Days, openGrowth, type SavedShare, type SourceName } from "./growth.ts";
import { canConnectSearch, isSearchOn } from "./search.ts";

/** How many weeks of newcomers are followed, and for how long. */
export const WEEKS = 8;
/** With fewer readers than this, a count could give away what one of them did. */
const SMALLEST_GROUP = 5;
/** How often I aim to post elsewhere. */
const SHARES_A_WEEK = 2;

export const GrowthRequest = z.object({
  days: z.coerce.number().int().min(7).max(365).default(90).describe("How many days back to look."),
  page: z
    .string()
    .max(100)
    .regex(/^\/[\w./-]*$/, "Use a page's address, like /blog/my-post/.")
    .optional()
    .describe("One page, like /blog/my-post/. Leave it out for the whole site."),
});
export type GrowthRequest = z.infer<typeof GrowthRequest>;

/** A count for each day, and the same stretch of time just before. A day that wasn't counted is null. */
interface Trend {
  points: (number | null)[];
  /** Null when none of these days has a number. */
  total: number | null;
  /**
   * As many days as were counted, from just before. Null when a day is missing from either, because
   * then there's nothing fair to compare.
   */
  before: { days: number; total: number } | null;
}

/** Something that's counted as a total, like followers. A day nobody looked is null. */
interface Level {
  id: string;
  name: string;
  points: (number | null)[];
  now: number | null;
  asOf: string | null;
  /** The change since the first number in this time, or null with only one. */
  gained: number | null;
}

/** The first and last day that have a number. */
function spanOf(numbers: Days) {
  const known = Object.keys(numbers).sort();
  return { from: known[0] as string | undefined, to: known.at(-1) ?? "" };
}

/** Adds up the numbers there are. Null when there are none, which isn't the same as zero. */
function sumKnown(numbers: (number | null | undefined)[]) {
  const known = numbers.filter((number) => typeof number === "number");
  return known.length ? sum(known) : null;
}

/** What each source said when it was last asked, and which of them are set up. */
export async function describeSources(
  context: Context,
  sources: Awaited<ReturnType<ReturnType<typeof openGrowth>["readSources"]>>,
) {
  const [hasSearch, canSubmitSitemap] = await Promise.all([
    isSearchOn(context),
    openGrowth(context).canSubmitSitemap(),
  ]);
  return {
    sources: (Object.keys(sources) as SourceName[]).map((name) => ({
      name,
      checkedAt: sources[name].checkedAt ?? null,
      problem: sources[name].problem ?? null,
      isAutomatic: sources[name].isAutomatic ?? false,
    })),
    canSee: {
      linkedin: Boolean(process.env.ZERNIO_API_KEY),
      x: Boolean(process.env.X_API_TOKEN),
      traffic: Boolean(process.env.GITHUB_STATS_TOKEN),
      search: hasSearch,
    },
    /** Whether the page can offer to connect Google Search. */
    canConnectSearch: canConnectSearch(),
    /** Whether that connection also sends Google the sitemap when I publish. */
    canSubmitSitemap,
  };
}

export async function describeGrowth(context: Context, { days: length, page }: GrowthRequest) {
  const growth = openGrowth(context);
  const stats = openStats(context);
  const [daily, sources, shares, visitors, posts] = await Promise.all([
    stats.read(length * 2),
    growth.readSources(),
    growth.listShares(),
    openRemembered(context).listDays(page),
    openBlog(context).list(),
  ]);
  const requestDays = Math.min(length * 2, 365);
  const requests: DayOfRequests[] = daily.slice(-requestDays);
  const every = daily.map(({ day }) => day);
  const days = every.slice(length);
  const isInRange = (day: string) => day >= days[0];

  /**
   * Turns numbers by day into a trend. Days outside "from" and "to" weren't counted, so they stay
   * empty. So does a day in between when "missing" is null, because nobody entered it.
   */
  const trend = (numbers: Days, { from, to } = spanOf(numbers), missing: 0 | null = 0): Trend => {
    const points = every.map((day) =>
      from !== undefined && day >= from && day <= to ? (numbers[day] ?? missing) : null,
    );
    const [earlier, recent] = [points.slice(0, length), points.slice(length)];
    // The latest numbers can be a few days late, so only the days up to the last one are compared.
    const counted = recent.slice(0, recent.findLastIndex((count) => count !== null) + 1);
    const before = earlier.slice(length - counted.length);
    const isFair = counted.length > 0 && ![...before, ...counted].includes(null);
    return {
      points: recent,
      total: sumKnown(recent),
      before: isFair ? { days: before.length, total: sumKnown(before)! } : null,
    };
  };
  const today = days.at(-1)!;
  const firstDay = (has: (totals: Totals) => boolean) =>
    daily.find(({ totals }) => has(totals))?.day;
  const peopleSpan = { from: firstDay(({ pages }) => Object.keys(pages).length > 0), to: today };
  const agentsSpan = { from: firstDay(({ agents }) => Object.keys(agents).length > 0), to: today };
  const fromTotals = (count: (totals: Totals) => number): Days =>
    Object.fromEntries(daily.map(({ day, totals }) => [day, count(totals)]));

  const viewsOf = (path?: string) =>
    trend(
      fromTotals(({ pages }) =>
        path ? (pages[path]?.views ?? 0) : sum(Object.values(pages).map(({ views }) => views)),
      ),
      peopleSpan,
    );
  const visits = trend(
    fromTotals(({ pages }) =>
      page ? (pages[page]?.visits ?? 0) : sum(Object.values(pages).map(({ visits }) => visits)),
    ),
    peopleSpan,
  );

  const agentsByPage = countAgents(requests);
  // Requests are only kept for a year, so there's nothing to say about a page's agents before that.
  const agentsFrom = agentsSpan.from && [agentsSpan.from, every.at(-requestDays)!].sort()[1];
  const agentsOf = (path: string) =>
    trend(agentsByPage.get(path) ?? {}, { from: agentsFrom, to: today });
  const everyAgent = trend(
    fromTotals(({ agents }) => sum(Object.values(agents).map((used) => sum(Object.values(used))))),
    agentsSpan,
  );

  const search = sources.search.numbers;
  // Google is a few days behind, so its latest days are empty rather than zero.
  const searchSpan = spanOf(search.impressions ?? {});
  const searchOf = (what: string, path?: string) =>
    trend(search[path ? `${path} ${what}` : what] ?? {}, searchSpan);

  const level = (id: string, name: string, numbers: Days = {}): Level => {
    const known = Object.keys(numbers).sort();
    const asOf = known.at(-1) ?? null;
    // The last number from before this time is where it starts from.
    const start = known.findLast((day) => day < days[0]) ?? known.find(isInRange);
    return {
      id,
      name,
      points: days.map((day) => numbers[day] ?? null),
      now: asOf ? numbers[asOf] : null,
      asOf,
      gained: asOf && start && start !== asOf ? numbers[asOf] - numbers[start] : null,
    };
  };
  const audience = [
    level("linkedin", "LinkedIn followers", sources.linkedin.numbers.followers),
    level("x", "X followers", sources.x.numbers.followers),
    level("github", "GitHub followers", sources.github.numbers.followers),
    level("email", "Email signups", sources.email.numbers.subscribers),
  ];

  const github = sources.github.numbers;
  const repos = Object.keys(github)
    .filter((what) => what.endsWith("/stars"))
    .map((what) => what.slice(0, -"/stars".length))
    .map((name) => ({
      name,
      stars: level(name, name, github[`${name}/stars`]),
      forks: level(name, name, github[`${name}/forks`]).now,
      views: github[`${name}/views`] ? trend(github[`${name}/views`]).total : null,
      clones: github[`${name}/clones`] ? trend(github[`${name}/clones`]).total : null,
    }))
    .sort((a, b) => (b.stars.now ?? 0) - (a.stars.now ?? 0) || (b.views ?? 0) - (a.views ?? 0));

  const wanted = shares.filter((share) => !page || share.page === page);
  const paths = new Set([
    ...daily.slice(length).flatMap(({ totals }) => Object.keys(totals.pages)),
    ...[...agentsByPage].flatMap(([path, numbers]) =>
      Object.keys(numbers).some(isInRange) ? [path] : [],
    ),
    ...shares.flatMap((share) => share.page ?? []),
  ]);

  const shownSince = daysFor(length)[0];
  const events = [
    ...posts
      .filter(({ slug }) => !page || page === `/blog/${slug}/`)
      .map(({ title, publishedAt }) => ({
        day: publishedAt.slice(0, 10),
        what: `Published “${title}”`,
      })),
    ...wanted.map(({ day, network, about }) => ({
      day,
      what: about ? `Posted on ${network}: ${about}` : `Posted on ${network}`,
    })),
  ]
    .filter(({ day }) => day >= shownSince)
    .sort((a, b) => a.day.localeCompare(b.day));

  return {
    page: page ?? null,
    days,
    people: { views: viewsOf(page), visits },
    agents: page ? agentsOf(page) : everyAgent,
    search: { impressions: searchOf("impressions", page), clicks: searchOf("clicks", page) },
    linkedin: {
      impressions: trend(sources.linkedin.numbers.impressions ?? {}, undefined, null),
      newFollowers: trend(sources.linkedin.numbers.newFollowers ?? {}, undefined, null),
    },
    /** One person can be in several of these, so they don't add up to a number of people. */
    audience,
    repos,
    shares: wanted,
    sharesThisWeek: { count: countThisWeek(shares), goal: SHARES_A_WEEK },
    /** What might explain a jump: new posts here, and posts elsewhere. */
    events: events.filter(({ day }) => isInRange(day)),
    /** Whether my following is growing. It isn't about one page, so it's only there for all of them. */
    progress: page ? null : describeFollowing(length, sources, events),
    readers: describeReturns(visitors, days[0]),
    agentsBack: describeAgents(
      requests
        .filter(({ day }) => isInRange(day))
        .map(({ day, agents }) => ({
          day,
          agents: agents.filter((request) => !page || pageOf(request) === page),
        })),
    ),
    pages: [...paths]
      .map((path) => ({
        path,
        views: viewsOf(path),
        agents: agentsOf(path),
        searchImpressions: searchOf("impressions", path).total,
        ...addResults(shares.filter((share) => share.page === path)),
      }))
      .sort(
        (a, b) =>
          (b.views.total ?? 0) - (a.views.total ?? 0) ||
          (b.agents.total ?? 0) - (a.agents.total ?? 0),
      ),
    ...(await describeSources(context, sources)),
  };
}
export type Growth = Awaited<ReturnType<typeof describeGrowth>>;

/** For my apps, which may never see what one reader did. Only I can, on the site. */
export function hideSmallGroups(growth: Growth) {
  const { people, cameBack, weeks } = growth.readers;
  return {
    ...growth,
    readers: {
      people,
      cameBack: people < SMALLEST_GROUP ? null : cameBack,
      weeks: weeks.filter((group) => group.people >= SMALLEST_GROUP),
    },
  };
}

/** How many pages an app hears about, busiest first. */
const PAGES_FOR_APPS = 50;

/**
 * What an app gets to read: the numbers day by day for the whole site or the page it asked about, and
 * only totals for each page. Every page's days would be most of the answer, and slow an agent down.
 */
export function describeForApp(growth: Growth, metric?: string) {
  const { page, pages, repos, progress, days } = growth;
  const total = ({ total, before }: Trend) => ({ total, before });
  const wanted = pages.filter(({ path }) => !page || path === page);
  return {
    ...hideSmallGroups(growth),
    progress: progress && describeProgressForApp(progress, days.length, metric),
    pages: wanted
      .slice(0, PAGES_FOR_APPS)
      .map((one) => ({ ...one, views: total(one.views), agents: total(one.agents) })),
    pagesLeftOut: Math.max(0, wanted.length - PAGES_FOR_APPS),
    repos: repos.map(({ stars: { points: _points, ...stars }, ...repo }) => ({ ...repo, stars })),
  };
}

/** What agents did on one day. */
interface DayOfRequests {
  day: string;
  agents: Tally[];
}

/** The page an agent opened, or that its tool was about. */
function pageOf({ used, post }: Tally) {
  if (post) return `/blog/${post}/`;
  return used.startsWith("/") ? used.replace(/ \(as Markdown\)$/, "") : null;
}

function countAgents(requests: DayOfRequests[]) {
  const pages = new Map<string, Days>();
  for (const { day, agents } of requests) {
    for (const request of agents) {
      const page = pageOf(request);
      if (!page) continue;
      const numbers = pages.get(page) ?? {};
      numbers[day] = (numbers[day] ?? 0) + request.times;
      pages.set(page, numbers);
    }
  }
  return pages;
}

function addResults(shares: SavedShare[]) {
  const add = (what: "impressions" | "reposts") =>
    sumKnown(shares.map(({ results }) => results[what]));
  return { shares: shares.length, shareImpressions: add("impressions"), reposts: add("reposts") };
}

/** Weeks start on Monday. */
function weekOf(day: string) {
  const time = Date.parse(day);
  return dayOf(time - ((new Date(time).getUTCDay() + 6) % 7) * DAY);
}

function countThisWeek(shares: SavedShare[]) {
  const thisWeek = weekOf(dayOf(Date.now()));
  return shares.filter(({ day }) => weekOf(day) === thisWeek).length;
}

/**
 * How many readers come back, from those who said I can remember them. Nobody else can be recognized,
 * so this is a sample. It groups people by their first week, and follows each group.
 */
export function describeReturns(people: string[][], since: string) {
  const recent = people.filter((days) => days.at(-1)! >= since);
  const thisWeek = Date.parse(weekOf(dayOf(Date.now())));
  const weeks = Array.from({ length: WEEKS }, (_, index) =>
    dayOf(thisWeek - (WEEKS - 1 - index) * 7 * DAY),
  );
  return {
    people: recent.length,
    /** They came on more than one day, the latest of them in this time. */
    cameBack: recent.filter((days) => days.length > 1).length,
    weeks: weeks.flatMap((week, index) => {
      const group = people.filter(([first]) => weekOf(first) === week);
      if (!group.length) return [];
      const back = weeks
        .slice(index + 1)
        .map((later) => group.filter((days) => days.some((day) => weekOf(day) === later)).length);
      return [{ week, people: group.length, back }];
    }),
  };
}

/** Which assistants come again and again. */
function describeAgents(requests: DayOfRequests[]) {
  const each = requests.flatMap(({ day, agents }) =>
    agents.map((request) => ({ ...request, day })),
  );
  return [...Map.groupBy(each, ({ agent }) => agent)]
    .map(([agent, theirs]) => ({
      agent,
      requests: sum(theirs.map(({ times }) => times)),
      days: new Set(theirs.map(({ day }) => day)).size,
      last: theirs
        .map(({ at, day }) => at ?? day)
        .sort()
        .at(-1)!,
    }))
    .sort((a, b) => b.days - a.days || b.requests - a.requests)
    .slice(0, 12);
}
