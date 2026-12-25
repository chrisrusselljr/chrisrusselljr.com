/**
 * Counts what people and AI agents do on the site, without knowing who they are.
 *
 * Nothing here keeps a visitor's name, IP address or cookie. A page view has a random id that lasts
 * until the page closes, so two views by one person look the same as two views by two people.
 * Readers who said I can remember them are counted here too, and remembered.ts keeps the rest.
 *
 *   views/<day>/<id>     one page view, replaced as the reader gets further
 *   agents/<day>/<id>    one request by an AI agent
 *   days/<day>           both of the above added up, after which they're deleted
 *   log/<day>            every request by an agent that day, so each one has a history
 *
 * What's added up from these is also saved in a store of its own, "summaries", so that opening the
 * stats page doesn't read every entry again. It can be deleted at any time.
 *
 * Blobs can't safely add one to a shared number, which is why each view gets its own entry.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isFinished, PARTS, wordsRead } from "../../../src/lib/reading.ts";
import { dayOf, daysAgo } from "../days.ts";
import { type Listed, workOutOnce } from "../storage/saved-work.ts";
import { isLive, openStore, type Site } from "../storage/store.ts";

const MAX_SECONDS = 60 * 60;
/** Entries a day for each first character of an id, so 16 times this in total. */
const MAX_PER_SHARD = 300;
const LOG_DAYS = 365;
/** The site opened the day before, and nearly every agent that day was mine, testing it. */
const AGENTS_COUNT_FROM = "2026-12-23";
/** A visit from a link that ends in ?utm_source=test isn't counted, for people or for agents. */
export const TEST = "test";
/** A button that gets someone started, such as a download, has a data-count that starts with this. */
const TRY = "try-";
/** Stands for this site among a page's sources. No real source has a slash in it. */
export const THIS_SITE = "/";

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
  /** The link's ?utm_campaign= tag. */
  campaign: z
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
  at?: string;
  /** What it called itself when it took a token. */
  name?: string;
  /** The company that provably sent it (lib/agents/signature.ts). */
  verifiedAs?: string;
  /** What its MCP client calls itself. */
  client?: string;
  /** The post it was about. */
  post?: string;
  /** Everything it says about itself. */
  userAgent?: string;
  country?: string;
  /** The page that led it here, without anything after a "?". */
  from?: string;
}

/** How often an agent used something, and when it last did. */
export type Tally = Pick<AgentRequest, "agent" | "name" | "verifiedAs" | "used" | "post" | "at"> & {
  times: number;
};

type Counts = Record<string, number>;

interface PageTotals {
  views: number;
  /** Views that started a visit, rather than following a link within the site. */
  visits: number;
  sources: Counts;
  clicks: Counts;
  /** Views where someone went on to try the thing, by where they came from. Older days don't have it. */
  tries?: Counts;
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

type CountedView = Omit<View, "id" | "day">;

/** What some of a day's entries add up to. */
interface Part {
  totals: Totals;
  agents: Tally[];
}
/** Change the number when what's in a Part changes, or how it's worked out. */
const PARTS_SAVED = "parts-2";

/** The kinds of entries that hold what agents did. */
const BY_AGENTS = ["agents", "log"];
const KINDS = ["views", "days", ...BY_AGENTS];

/** Previews get their own store, so testing never touches the real numbers. */
export function openStats(site: Site) {
  const store = openStore(site, "stats");
  const summaries = openStore(site, "summaries");

  /** Skips the write once a day is full, so a flood can't fill the store. */
  async function add(kind: "views" | "agents", day: string, id: string, entry: object) {
    const { blobs } = await store.list({ prefix: `${kind}/${day}/${id[0]}` });
    const key = `${kind}/${day}/${id}`;
    if (blobs.length >= MAX_PER_SHARD && !blobs.some((blob) => blob.key === key)) return;
    await store.setJSON(key, entry);
  }

  /** Each kind is listed by itself, at the same time, because a list comes 1,000 entries at a time. */
  async function list(kinds = KINDS) {
    const lists = await Promise.all(kinds.map((kind) => store.list({ prefix: `${kind}/` })));
    return lists.flatMap(({ blobs }) => blobs);
  }

  /** The keys of some kinds, or of all of them, grouped by day. */
  async function keysByDay(kinds?: string[]) {
    return Map.groupBy(
      (await list(kinds)).map(({ key }) => key),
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

  /** Every entry in the store. The ones for one view or request are in 16 groups a day, by id. */
  async function groupsOfEntries() {
    return Map.groupBy<string, Listed>(await list(), ({ key }) => {
      const [kind, day, id] = key.split("/");
      return id ? `${kind}/${day}/${id[0]}` : key;
    });
  }

  async function addUp(keys: string[]): Promise<Part> {
    const [saved] = await readAll<Totals>(keys, "days/");
    if (saved) return { totals: saved, agents: [] };
    const views = await readAll<CountedView>(keys, "views/");
    const logs = await readAll<AgentRequest[]>(keys, "log/");
    const requests = await readAll<AgentRequest>(keys, "agents/");
    return { totals: total(views, requests), agents: tally([...logs.flat(), ...requests]) };
  }

  /** One day's totals: the saved ones, or worked out from its separate entries. */
  async function totalsFor(keys: string[]) {
    const [saved] = await readAll<Totals>(keys, "days/");
    if (saved) return saved;
    return total(
      await readAll<CountedView>(keys, "views/"),
      await readAll<AgentRequest>(keys, "agents/"),
    );
  }

  const agentsCount = (day: string) => !isLive(site) || day >= AGENTS_COUNT_FROM;

  return {
    /** Takes views from today, or from yesterday for a page left open past midnight. */
    async addView({ id, day, ...view }: View) {
      if (day !== daysAgo(0) && day !== daysAgo(1)) return;
      await add("views", day, id, view);
    },

    async addAgentRequest(request: AgentRequest) {
      const at = new Date().toISOString();
      await add("agents", dayOf(Date.parse(at)), randomUUID(), { ...request, at });
    },

    /** Each day's totals, and what each agent used, oldest first, ending today. Days are in UTC. */
    async read(days: number) {
      const wanted = Array.from({ length: days }, (_, index) => daysAgo(days - 1 - index));
      const dayIn = (group: string) => group.split("/")[1];
      const isWanted = (group: string) => dayIn(group) >= wanted[0];
      const parts = await workOutOnce(summaries, PARTS_SAVED, groupsOfEntries(), isWanted, addUp);
      const byDay = Map.groupBy(parts.keys(), dayIn);
      return wanted.map((day) => {
        const of = (kind: string) =>
          (byDay.get(day) ?? [])
            .filter((group) => group.startsWith(`${kind}/`))
            .map((group) => parts.get(group)!);
        const requests = of("agents");
        // Entries can be left over for a while after they were added up, and mustn't count twice.
        const [closed] = of("days");
        const [log] = of("log");
        const totals =
          closed?.totals ?? merge([...of("views"), ...requests].map(({ totals }) => totals));
        if (!agentsCount(day)) return { day, totals: { ...totals, agents: {} }, agents: [] };
        return { day, totals, agents: log?.agents ?? requests.flatMap(({ agents }) => agents) };
      });
    },

    /** Every request by an agent in the last few days, in no particular order. */
    async readAgents(days: number) {
      const oldest = daysAgo(days - 1);
      const recent = [...(await keysByDay(BY_AGENTS))].filter(
        ([day]) => day >= oldest && agentsCount(day),
      );
      const requests = await Promise.all(
        recent.map(async ([, keys]) => {
          const [log] = await readAll<AgentRequest[]>(keys, "log/");
          return log ?? (await readAll<AgentRequest>(keys, "agents/"));
        }),
      );
      return requests.flat();
    },

    /** Deletes what some agents did. The daily totals stay, and say only which assistant it was. */
    async forgetAgents(isWanted: (request: AgentRequest) => boolean) {
      const forgetDay = async ([day, keys]: [string, string[]]) => {
        const [log] = await readAll<AgentRequest[]>(keys, "log/");
        if (log?.some(isWanted)) {
          await store.setJSON(
            `log/${day}`,
            log.filter((request) => !isWanted(request)),
          );
        }
        const separate = keys.filter((key) => key.startsWith("agents/"));
        await Promise.all(
          separate.map(async (key) => {
            const request = await store.get(key, { type: "json" });
            if (request && isWanted(request)) await store.delete(key);
          }),
        );
      };
      await Promise.all([...(await keysByDay(BY_AGENTS))].map(forgetDay));
      await summaries.delete(PARTS_SAVED); // they name the agents too
    },

    /**
     * Replaces finished days with their totals. The two most recent days stay open
     * because their views can still change. If this stops halfway, the next run carries on. Parts
     * that older code saved go too, because they name agents and nothing reads them any more.
     */
    async closeDays() {
      const { blobs } = await summaries.list({ prefix: "parts-" });
      const older = blobs.filter(({ key }) => key !== PARTS_SAVED);
      await Promise.all(older.map(({ key }) => summaries.delete(key)));
      for (const [day, keys] of await keysByDay()) {
        if (day < daysAgo(LOG_DAYS) && keys.includes(`log/${day}`))
          await store.delete(`log/${day}`);
        const entries = keys.filter((key) => /^(views|agents)\//.test(key));
        if (day >= daysAgo(1) || !entries.length) continue;
        const requests = await readAll<AgentRequest>(keys, "agents/");
        if (requests.length) await store.setJSON(`log/${day}`, requests, { onlyIfNew: true });
        // Never replaces totals that exist: those already include whatever is left over.
        await store.setJSON(`days/${day}`, await totalsFor(keys), { onlyIfNew: true });
        await Promise.all(entries.map((key) => store.delete(key)));
      }
    },
  };
}

function total(views: CountedView[], requests: AgentRequest[]): Totals {
  const totals: Totals = { pages: {}, agents: {} };

  for (const view of views) {
    const { path, source, clicks, reading } = view;
    const page = (totals.pages[path] ??= emptyPage());
    page.views += 1;
    if (source) {
      page.visits += 1;
      count(page.sources, source);
    }
    for (const click of clicks) count(page.clicks, click);
    if (clicks.some((click) => click.startsWith(TRY))) count(page.tries!, source ?? THIS_SITE);
    if (!reading) continue;

    const reads = (page.reads ??= emptyReads());
    reads.readers += 1;
    reads.finished += isFinished(reading) ? 1 : 0;
    reads.seconds += sum(reading.seconds);
    reads.wordsRead += wordsRead(reading);
    for (let part = 0; part < PARTS; part++) {
      if (part < reading.reached) reads.reached[part] += 1;
      reads.partSeconds[part] += reading.seconds[part];
    }
  }

  for (const { agent, used } of requests) count((totals.agents[agent] ??= noCounts()), used);
  return totals;
}

/** Counts the requests that are alike. */
function tally(requests: AgentRequest[]): Tally[] {
  const alike = Map.groupBy(requests, ({ agent, name, verifiedAs, used, post }) =>
    JSON.stringify([agent, name, verifiedAs, used, post]),
  );
  return [...alike.values()].map((group) => {
    const [{ agent, name, verifiedAs, used, post }] = group;
    const at = group.reduce((last, { at = "" }) => (at > last ? at : last), "");
    return { agent, name, verifiedAs, used, post, at: at || undefined, times: group.length };
  });
}

/** Adds several days together. */
export function merge(days: Totals[]) {
  const merged: Totals = { pages: {}, agents: {} };
  for (const { pages, agents } of days) {
    for (const [path, page] of Object.entries(pages)) {
      const into = (merged.pages[path] ??= emptyPage());
      into.views += page.views;
      into.visits += page.visits;
      addCounts(into.sources, page.sources);
      addCounts(into.clicks, page.clicks);
      addCounts(into.tries!, page.tries ?? {});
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
  tries: noCounts(),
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
