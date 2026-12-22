/**
 * Counts what people and AI agents do on the site, without knowing who they are.
 *
 * Nothing here sees a name, an IP address or a cookie, and no visitor gets an id. A page
 * view has a random id that lasts until the page closes, so two views by one person look
 * the same as two views by two people.
 *
 *   views/<day>/<id>     one page view, replaced as the reader gets further
 *   agents/<day>/<id>    one request by an AI agent
 *   days/<day>           both of the above added up, after which they're deleted
 *
 * Blobs can't safely add one to a shared number, which is why each view gets its own entry.
 */
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { nameAgent } from "./agents.ts";
import { isLive } from "./auth.ts";

/** Posts are measured in this many equal parts, from top to bottom. */
export const PARTS = 10;
const MAX_SECONDS = 60 * 60;
/** 450 words a minute. Anyone going faster is skimming, so those words don't count as read. */
const FASTEST_WORDS_PER_SECOND = 7.5;
/** Entries a day for each first character of an id, so 16 times this in total. */
const MAX_PER_SHARD = 300;

type Site = Pick<Context, "deploy">;

/** What a page sends about itself. Everything is short and plain, because anyone can send it. */
export const View = z.object({
  id: z.uuid(),
  day: z.iso.date(),
  path: z
    .string()
    .max(100)
    .regex(/^\/[\w./-]*$/),
  /** The site or link tag that led here. Missing when it was another page of this site. */
  source: z
    .string()
    .max(60)
    .regex(/^[\w.-]+$/)
    .optional(),
  clicks: z
    .array(
      z
        .string()
        .max(80)
        .regex(/^[\w./ -]+$/),
    )
    .max(20),
  /** Only for posts. */
  reading: z
    .object({
      words: z.int().min(1).max(50_000),
      /** How many parts have been on screen. */
      reached: z.int().min(0).max(PARTS),
      /** Seconds spent on each part. */
      seconds: z.array(z.number().min(0).max(MAX_SECONDS)).length(PARTS),
    })
    .optional(),
});
export type View = z.infer<typeof View>;

export interface AgentRequest {
  agent: string;
  /** A page address, or the name of a tool. */
  used: string;
}

type Counts = Record<string, number>;

interface PageTotals {
  views: number;
  /** Views that started a visit, rather than following a link within the site. */
  visits: number;
  sources: Counts;
  clicks: Counts;
  reads?: ReadTotals;
}

interface ReadTotals {
  readers: number;
  finished: number;
  seconds: number;
  wordsRead: number;
  /** For each part, how many readers got there and how long they spent in all. */
  reached: number[];
  partSeconds: number[];
}

export interface Totals {
  pages: Record<string, PageTotals>;
  /** Agent name, then page or tool, then how often. */
  agents: Record<string, Counts>;
}

export const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const daysAgo = (count: number) => dayOf(new Date(Date.now() - count * 86_400_000));

/** Previews get their own store, so testing never touches the real numbers. */
export function openStats(site: Site) {
  const store = getStore({
    name: isLive(site) ? "stats" : "stats-preview",
    consistency: "strong",
  });

  /** Skips the write once a day is full, so a flood can't fill the store. */
  async function add(kind: "views" | "agents", day: string, id: string, entry: object) {
    const { blobs } = await store.list({ prefix: `${kind}/${day}/${id[0]}` });
    const key = `${kind}/${day}/${id}`;
    if (blobs.length >= MAX_PER_SHARD && !blobs.some((blob) => blob.key === key)) return;
    await store.setJSON(key, entry);
  }

  /** Every key in the store, grouped by day. */
  async function keysByDay() {
    const { blobs } = await store.list();
    return Map.groupBy(
      blobs.map(({ key }) => key),
      (key) => key.split("/")[1],
    );
  }

  async function readAll<T>(keys: string[], kind: string) {
    const wanted = keys.filter((key) => key.startsWith(kind));
    const entries = await Promise.all(
      wanted.map((key): Promise<T | null> => store.get(key, { type: "json" })),
    );
    return entries.filter((entry) => entry !== null);
  }

  /** One day's totals: the saved ones, or worked out from its separate entries. */
  async function totalsFor(keys: string[]) {
    const [saved] = await readAll<Totals>(keys, "days/");
    if (saved) return saved;
    return total(await readAll<View>(keys, "views/"), await readAll<AgentRequest>(keys, "agents/"));
  }

  return {
    /** Takes views from today, or from yesterday for a page left open past midnight. */
    async addView({ id, day, ...view }: View) {
      if (day !== daysAgo(0) && day !== daysAgo(1)) return;
      await add("views", day, id, view);
    },

    async addAgentRequest(request: AgentRequest) {
      await add("agents", daysAgo(0), randomUUID(), request);
    },

    /** Each day's totals, oldest first, ending today. Days are in UTC. */
    async read(days: number) {
      const wanted = Array.from({ length: days }, (_, index) => daysAgo(days - 1 - index));
      const keys = await keysByDay();
      return Promise.all(
        wanted.map(async (day) => ({ day, totals: await totalsFor(keys.get(day) ?? []) })),
      );
    },

    /**
     * Replaces finished days with their totals. The two most recent days stay open
     * because their views can still change. If this stops halfway, the next run carries on.
     */
    async closeDays() {
      for (const [day, keys] of await keysByDay()) {
        const entries = keys.filter((key) => !key.startsWith("days/"));
        if (day >= daysAgo(1) || !entries.length) continue;
        // Never replaces totals that exist: those already include whatever is left over.
        await store.setJSON(`days/${day}`, await totalsFor(keys), { onlyIfNew: true });
        await Promise.all(entries.map((key) => store.delete(key)));
      }
    },
  };
}

/**
 * Counts an AI agent using one of the site's tools, such as "get_resume". It runs after
 * the reply and never fails, so a tool doesn't have to wait for it or worry about it.
 */
export function recordAgentAction(request: Request, context: Context, action: string) {
  const agent = nameAgent(request.headers.get("user-agent")) ?? "Other";
  context.waitUntil(
    openStats(context)
      .addAgentRequest({ agent, used: action })
      .catch((error: Error) => console.warn("Couldn't count an agent:", error.message)),
  );
}

function total(views: Omit<View, "id" | "day">[], requests: AgentRequest[]): Totals {
  const totals: Totals = { pages: {}, agents: {} };

  for (const { path, source, clicks, reading } of views) {
    const page = (totals.pages[path] ??= emptyPage());
    page.views += 1;
    if (source) {
      page.visits += 1;
      count(page.sources, source);
    }
    for (const click of clicks) count(page.clicks, click);
    if (!reading) continue;

    const seconds = sum(reading.seconds);
    const seen = (reading.words * reading.reached) / PARTS;
    const wordsRead = Math.round(Math.min(seen, seconds * FASTEST_WORDS_PER_SECOND));
    const reads = (page.reads ??= emptyReads());
    reads.readers += 1;
    reads.finished += wordsRead >= reading.words * 0.9 ? 1 : 0;
    reads.seconds += seconds;
    reads.wordsRead += wordsRead;
    for (let part = 0; part < PARTS; part++) {
      if (part < reading.reached) reads.reached[part] += 1;
      reads.partSeconds[part] += reading.seconds[part];
    }
  }

  for (const { agent, used } of requests) count((totals.agents[agent] ??= noCounts()), used);
  return totals;
}

/** Adds several days together. */
export function merge(days: Totals[]): Totals {
  const merged: Totals = { pages: {}, agents: {} };
  for (const { pages, agents } of days) {
    for (const [path, page] of Object.entries(pages)) {
      const into = (merged.pages[path] ??= emptyPage());
      into.views += page.views;
      into.visits += page.visits;
      addCounts(into.sources, page.sources);
      addCounts(into.clicks, page.clicks);
      if (!page.reads) continue;

      const reads = (into.reads ??= emptyReads());
      reads.readers += page.reads.readers;
      reads.finished += page.reads.finished;
      reads.seconds += page.reads.seconds;
      reads.wordsRead += page.reads.wordsRead;
      for (let part = 0; part < PARTS; part++) {
        reads.reached[part] += page.reads.reached[part];
        reads.partSeconds[part] += page.reads.partSeconds[part];
      }
    }
    for (const [agent, used] of Object.entries(agents)) {
      addCounts((merged.agents[agent] ??= noCounts()), used);
    }
  }
  return merged;
}

/** No prototype, so a visitor can't confuse the count with a name like "constructor". */
export const noCounts = (): Counts => Object.create(null);

const emptyPage = (): PageTotals => ({
  views: 0,
  visits: 0,
  sources: noCounts(),
  clicks: noCounts(),
});

const emptyReads = (): ReadTotals => ({
  readers: 0,
  finished: 0,
  seconds: 0,
  wordsRead: 0,
  reached: Array(PARTS).fill(0),
  partSeconds: Array(PARTS).fill(0),
});

export const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);

function count(counts: Counts, name: string, by = 1) {
  counts[name] = (counts[name] ?? 0) + by;
}

export function addCounts(into: Counts, from: Counts) {
  for (const [name, by] of Object.entries(from)) count(into, name, by);
}
