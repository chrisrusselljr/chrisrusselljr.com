/** Turns the counts into something worth reading, for the stats page and for Claude. */
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { listAgents } from "../agents/history.ts";
import { PARTS } from "../../../src/lib/reading.ts";
import { addCounts, merge, noCounts, openStats, sum } from "./stats.ts";

/** Below this, one slow reader could make a passage look like a problem. */
const ENOUGH_READERS = 5;
/** A part is slow when it takes this many times as long as the post's typical part. */
const SLOW = 1.5;
const OPENING_WORDS = 12;

export const StatsRequest = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30).describe("How many days back to look."),
  path: z
    .string()
    .regex(/^\/blog\/[a-z0-9-]+\/$/, "Use a post's address, like /blog/my-post/.")
    .optional()
    .describe(
      "One post, like /blog/my-post/, to see how far people read and where they slow down.",
    ),
});

export async function summarize(context: Context, days: number) {
  const stats = openStats(context);
  const [daily, requests] = await Promise.all([stats.read(days), stats.readAgents(days)]);
  const { pages, agents, visitors } = merge(daily.map(({ totals }) => totals));

  const sources = noCounts();
  const clicks = noCounts();
  for (const page of Object.values(pages)) {
    addCounts(sources, page.sources);
    addCounts(clicks, page.clicks);
  }

  return {
    days: daily.map(({ day, totals }) => ({
      day,
      views: sum(Object.values(totals.pages).map((page) => page.views)),
    })),
    visits: sum(Object.values(pages).map((page) => page.visits)),
    views: sum(Object.values(pages).map((page) => page.views)),
    wordsRead: sum(Object.values(pages).map((page) => page.reads?.wordsRead ?? 0)),
    agentRequests: sum(Object.values(agents).map((used) => sum(Object.values(used)))),
    pages: Object.entries(pages)
      .map(([path, { views, reads }]) => ({
        path,
        views,
        ...(reads && {
          finishedPercent: percent(reads.finished, reads.readers),
          averageSeconds: Math.round(reads.seconds / reads.readers),
          wordsRead: reads.wordsRead,
        }),
      }))
      .sort((a, b) => b.views - a.views),
    sources: ranked(sources),
    clicks: ranked(clicks),
    /** Clicks on links to follow me elsewhere, by page. They have a data-count that starts with "follow-". */
    follows: Object.entries(pages)
      .flatMap(([path, { clicks }]) =>
        Object.entries(clicks)
          .filter(([name]) => name.startsWith("follow-"))
          .map(([name, count]) => ({ path, name: name.slice("follow-".length), count })),
      )
      .sort((a, b) => b.count - a.count),
    /** Counted once for each visit. */
    places: ranked(visitors.place),
    devices: ranked(visitors.device),
    browsers: ranked(visitors.browser),
    systems: ranked(visitors.system),
    campaigns: ranked(visitors.campaign),
    agents: listAgents(requests),
  };
}
export type Summary = Awaited<ReturnType<typeof summarize>>;

/** How far people get in one post and where they slow down, or null if nobody has read it. */
export async function summarizePost(context: Context, days: number, path: string, origin: string) {
  const daily = await openStats(context).read(days);
  const page = merge(daily.map(({ totals }) => totals)).pages[path];
  if (!page?.reads) return null;

  const { readers, reached, partSeconds } = page.reads;
  const seconds = partSeconds.map((total, part) => (reached[part] ? total / reached[part] : 0));
  const typical = [...seconds].sort((a, b) => a - b)[Math.floor(PARTS / 2)];
  const openings = await findOpenings(origin + path);

  return {
    path,
    readers,
    parts: seconds.map((average, part) => ({
      startsNear: openings?.[part] ?? null,
      reachedPercent: percent(reached[part], readers),
      averageSeconds: Math.round(average),
      slow: reached[part] >= ENOUGH_READERS && average >= Math.max(typical, 1) * SLOW,
    })),
    sources: ranked(page.sources),
    clicks: ranked(page.clicks),
  };
}
export type PostSummary = NonNullable<Awaited<ReturnType<typeof summarizePost>>>;

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

const ranked = (counts: Record<string, number>) =>
  Object.entries(counts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

/**
 * The first words of each part, taken from the public page. Parts are measured by height
 * and this counts words, so in a post with big pictures it's only roughly the right place.
 */
async function findOpenings(url: string) {
  const html = await fetch(url)
    .then((response) => (response.ok ? response.text() : ""))
    .catch(() => "");
  const text = html.match(/<div[^>]* data-reading[^>]*>([\s\S]*?)<\/article>/)?.[1];
  if (!text) return null;

  const words = text
    .replace(/<[^>]+>/g, " ")
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&quot;|&#34;|&#x22;/g, '"')
    .replace(/&lt;|&#x3C;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;|&#38;|&#x26;/g, "&")
    .split(/\s+/)
    .filter(Boolean);
  return Array.from({ length: PARTS }, (_, part) => {
    const start = Math.floor((words.length * part) / PARTS);
    return words.slice(start, start + OPENING_WORDS).join(" ");
  });
}
