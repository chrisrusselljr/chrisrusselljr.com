/**
 * How each launch did, for the launches page and for Claude.
 *
 * The number to compare is how many of every 100 views went on to try the thing. Launches are only
 * compared over the same number of days, so an older one doesn't win by being older.
 */
import type { Context } from "@netlify/functions";
import { SITE } from "../../../src/config.ts";
import { placeOf } from "../../../src/lib/places.ts";
import { pathOf } from "../../../src/lib/projects.ts";
import { PROJECTS } from "../../../src/projects.ts";
import { type Days, openGrowth } from "../growth/growth.ts";
import { openStats, sum, THIS_SITE, type Totals } from "../stats/stats.ts";
import { FURTHEST_DAYS, type Launch, openLaunches } from "./launches.ts";

const DAY = 86_400_000;
/** How long after a launch I look at it. The day itself is the first. */
export const SPANS = [1, 7, 30] as const;

type PageTotals = Totals["pages"][string];

/** Null is a number that nobody has, which isn't the same as zero. */
interface Result {
  span: number;
  /** How many of those days have begun. */
  days: number;
  views: number;
  /** How many of those views went on to try it. */
  tried: number | null;
  stars: number | null;
  /** Where the views came from, the most first. They add up to all of them. */
  from: { name: string; views: number; tried: number | null }[];
}

export interface LaunchReport extends Launch {
  name: string;
  page: string;
  links: { place: string; url: string }[];
  results: Result[];
}

export interface Launches {
  launches: LaunchReport[];
  projects: { slug: string; name: string; page: string; video?: string; pictures: string[] }[];
}

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const addDays = (day: string, count: number) => dayOf(Date.parse(day) + count * DAY);

export async function describeLaunches(context: Context): Promise<Launches> {
  const launches = await openLaunches(context).list();
  const projects = PROJECTS.map((project) => {
    const { slug, name, video, pictures } = project;
    const { cover, chat, work } = pictures ?? {};
    return {
      slug,
      name,
      page: new URL(pathOf(project), SITE).href,
      video: video?.src,
      pictures: [cover, chat, work].flatMap((picture) => picture?.src ?? []),
    };
  });
  const today = dayOf(Date.now());
  const oldest = launches.at(-1)?.day ?? today;
  const age = Math.max(0, (Date.parse(today) - Date.parse(oldest)) / DAY);
  const [daily, { github }] = await Promise.all([
    openStats(context).read(Math.min(age, FURTHEST_DAYS) + 1),
    openGrowth(context).readSources(),
  ]);

  return {
    projects,
    launches: launches.flatMap((launch) => {
      const project = PROJECTS.find(({ slug }) => slug === launch.project);
      if (!project) return []; // it was taken off the site
      const page = pathOf(project);
      const repo = new URL(project.repo).pathname.split("/")[2];
      return {
        ...launch,
        name: project.name,
        page,
        links: launch.places.map((place) => ({ place, url: linkTo(page, place) })),
        results: SPANS.map((span) => {
          const end = addDays(launch.day, span - 1);
          const counted = daily.filter(({ day }) => day >= launch.day && day <= end);
          return {
            span,
            days: counted.length,
            ...countPage(counted.flatMap(({ totals }) => totals.pages[page] ?? [])),
            stars: gained(github.numbers[`${repo}/stars`], launch.day, end),
          };
        }),
      };
    }),
  };
}

function linkTo(page: string, place: string) {
  const url = new URL(page, SITE);
  url.searchParams.set("utm_source", place);
  return url.href;
}

function countPage(pages: PageTotals[]) {
  const from = new Map<string, { name: string; views: number; tried: number }>();
  const add = (source: string, what: "views" | "tried", count: number) => {
    const name = nameOf(source);
    const row = from.get(name) ?? { name, views: 0, tried: 0 };
    row[what] += count;
    from.set(name, row);
  };
  for (const { views, visits, sources, tries } of pages) {
    if (views > visits) add(THIS_SITE, "views", views - visits);
    for (const [source, count] of Object.entries(sources)) add(source, "views", count);
    for (const [source, count] of Object.entries(tries ?? {})) add(source, "tried", count);
  }
  // A day from before tries were counted would make the rest look worse than it was.
  const isKnown = pages.every(({ tries }) => tries);
  const rows = [...from.values()].sort((a, b) => b.views - a.views);
  return {
    views: sum(rows.map(({ views }) => views)),
    tried: isKnown ? sum(rows.map(({ tried }) => tried)) : null,
    from: rows.map((row) => (isKnown ? row : { ...row, tried: null })),
  };
}

/** Anyone can make up a source, so only the ones I know are named. */
function nameOf(source: string) {
  if (source === THIS_SITE) return "Your own site";
  if (source === "direct") return "Unknown";
  return placeOf(source)?.name ?? "Other sites";
}

/** The change since just before the launch, or since its first day if nobody looked before that. */
function gained(numbers: Days = {}, start: string, end: string) {
  const known = Object.keys(numbers).sort();
  const from = known.findLast((day) => day < start) ?? known.find((day) => day >= start);
  const to = known.findLast((day) => day >= start && day <= end);
  return from && to && from < to ? numbers[to] - numbers[from] : null;
}
