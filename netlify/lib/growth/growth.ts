/**
 * Numbers about my audience from outside the site, one for each day, so that growth can be seen.
 *
 *   sources/<name>    one source's numbers, by day, and how its last check went
 *   shares            what I've posted elsewhere, and how it did
 *   search            what lets the site use my Search Console, locked by search.ts
 *
 * These are checked by themselves (collect.ts and social.ts), once they're set up. Any of LinkedIn's
 * and X's can also be typed in, or come from LinkedIn's own export. A day without a number stays
 * empty, because a guess would look just like a fact.
 */
import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { z } from "zod";
import { isLive, type Site } from "../accounts/auth.ts";

const SOURCES = ["linkedin", "x", "github", "search", "email"] as const;
export type SourceName = (typeof SOURCES)[number];

/** A number for each day that has one. */
export type Days = Record<string, number>;

export interface Source {
  /** The last time a check worked, or a number was entered. */
  checkedAt?: string;
  /** The last time a check read something. Typing a number in doesn't change it. */
  readAt?: string;
  /** A check by itself has read all of it, so it's set up. */
  isAutomatic?: boolean;
  /** Why the last check failed, in words for me. */
  problem?: string;
  numbers: Record<string, Days>;
}

/** What a check found. With a problem too, only some of it could be read. */
export interface Found {
  numbers: Source["numbers"];
  problem?: string;
}

/** Something I can fix. The message is shown on the page. */
export class Problem extends Error {}

/**
 * A key from the settings, if it's there. One with a line break pasted into it would make fetch fail with
 * the whole key in its message, which would then be in the log.
 */
export function readKey(name: string) {
  const key = process.env[name]?.trim();
  if (key && !/^[\x21-\x7e]+$/.test(key)) {
    throw new Problem(`${name} has a space or a line break inside it. Please paste it again.`);
  }
  return key || undefined;
}

const Count = z.number().int().min(0).max(1_000_000_000);
const Day = z.iso.date().refine((day) => day <= today(), "That day hasn’t happened yet.");
const Address = z
  .url({ protocol: /^https$/, error: "Use the post’s full address, starting with https://." })
  .max(500);

export const Results = z.object({
  impressions: Count.optional().describe("How often it was seen. X calls these views."),
  reactions: Count.optional().describe("Likes and other reactions."),
  comments: Count.optional(),
  reposts: Count.optional(),
  engagements: Count.optional().describe("LinkedIn's own total of clicks and reactions."),
});
export type Results = z.infer<typeof Results>;

/** A day's numbers for my LinkedIn or X account. */
export const Entry = z.object({
  network: z.enum(["linkedin", "x"]),
  day: Day,
  followers: Count.optional().describe("How many followers there were that day."),
  newFollowers: Count.optional().describe("How many people followed that day."),
  impressions: Count.optional().describe("How often posts were seen that day, for that day only."),
  engagements: Count.optional().describe("Reactions, comments, reposts and clicks that day."),
});
export type Entry = z.infer<typeof Entry>;

/** Something I posted elsewhere. Sending the same address again updates its results. */
export const Share = z.object({
  url: Address,
  day: Day.describe("The day it was posted."),
  about: z.string().trim().max(120).optional().describe("A few words to know it by."),
  page: z
    .string()
    .max(100)
    .regex(/^\/[\w./-]*$/)
    .optional()
    .describe("The page of the site it was about, like /blog/my-post/."),
  results: Results.default({}),
});
export type Share = z.infer<typeof Share>;
export type SavedShare = Share & { id: string; network: string; updatedAt: string };

const MAX_SHARES = 1000;

const today = () => new Date().toISOString().slice(0, 10);

/** Previews get their own store, so testing never touches the real numbers. */
export function openGrowth(site: Site) {
  const store = getStore({
    name: isLive(site) ? "growth" : "growth-preview",
    consistency: "strong",
  });

  /** Changes one entry, and tries again if another change got in first. */
  async function change<T>(key: string, empty: T, edit: (value: T) => T) {
    for (let tries = 0; tries < 5; tries++) {
      const entry = await store.getWithMetadata(key, { type: "json" });
      const condition = entry?.etag ? { onlyIfMatch: entry.etag } : { onlyIfNew: true as const };
      const { modified } = await store.setJSON(key, edit(entry?.data ?? empty), condition);
      if (modified) return;
    }
    throw new Error("Those numbers kept changing.");
  }

  const readShares = async (): Promise<Record<string, SavedShare>> =>
    (await store.get("shares", { type: "json" })) ?? {};

  return {
    async readSources() {
      const entries = await Promise.all(
        SOURCES.map(async (name) => {
          const source: Source | null = await store.get(`sources/${name}`, { type: "json" });
          return [name, source ?? { numbers: {} }] as const;
        }),
      );
      return Object.fromEntries(entries) as Record<SourceName, Source>;
    },

    /**
     * Adds numbers to a source. A newer number for the same day takes the place of the older one.
     * With a problem, these are only what could be read.
     */
    async save(name: SourceName, numbers: Source["numbers"], problem?: string) {
      await change<Source>(`sources/${name}`, { numbers: {} }, (source) => ({
        checkedAt: new Date().toISOString(),
        readAt: new Date().toISOString(),
        isAutomatic: source.isAutomatic || !problem,
        ...(problem && { problem }),
        numbers: merge(source.numbers, numbers),
      }));
    },

    /** Keeps what's there, and says why there's nothing newer. */
    async saveProblem(name: SourceName, problem: string) {
      await change<Source>(`sources/${name}`, { numbers: {} }, (source) => ({
        ...source,
        problem,
      }));
    },

    readSearchLock: (): Promise<string | null> => store.get("search", { type: "text" }),
    saveSearchLock: (locked: string, allows: { canSubmit: boolean }) =>
      store.set("search", locked, { metadata: allows }),
    /** Whether I've let the site send Google its sitemap, and not only read. */
    canSubmitSitemap: async () => (await store.getMetadata("search"))?.metadata.canSubmit === true,

    async enter(entries: Entry[]) {
      const byNetwork = Map.groupBy(entries, ({ network }) => network);
      for (const [network, days] of byNetwork) {
        const numbers: Source["numbers"] = {};
        for (const { network: _network, day, ...counts } of days) {
          for (const [what, count] of Object.entries(counts)) {
            if (count !== undefined) (numbers[what] ??= {})[day] = count;
          }
        }
        await change<Source>(`sources/${network}`, { numbers: {} }, (source) => ({
          ...source, // what went wrong with the last check is still wrong
          checkedAt: new Date().toISOString(),
          numbers: merge(source.numbers, numbers),
        }));
      }
    },

    /** Newest first. */
    async listShares() {
      return Object.values(await readShares()).sort((a, b) => b.day.localeCompare(a.day));
    },

    /**
     * Saves posts, or newer results for them. An export only covers the days I picked, so its number
     * can be lower than one from before. These only ever go up, so the higher one is right.
     */
    async addShares(shares: Share[]) {
      await change<Record<string, SavedShare>>("shares", {}, (saved) => {
        const next = { ...saved };
        for (const share of shares) {
          const id = idOf(share.url);
          const before = next[id];
          const results = { ...before?.results };
          for (const [what, count] of Object.entries(share.results) as [keyof Results, number][]) {
            if (count !== undefined) results[what] = Math.max(count, results[what] ?? 0);
          }
          next[id] = {
            ...before,
            ...JSON.parse(JSON.stringify(share)), // leaves out what wasn't given
            id,
            network: networkOf(share.url),
            results,
            updatedAt: new Date().toISOString(),
          };
        }
        const newest = Object.entries(next).sort(([, a], [, b]) => b.day.localeCompare(a.day));
        return Object.fromEntries(newest.slice(0, MAX_SHARES));
      });
    },

    async removeShare(id: string) {
      await change<Record<string, SavedShare>>("shares", {}, ({ [id]: _gone, ...rest }) => rest);
    },
  };
}

function merge(old: Source["numbers"], newer: Source["numbers"]) {
  const changed = Object.entries(newer).map(([what, days]) => [what, { ...old[what], ...days }]);
  return { ...old, ...Object.fromEntries(changed) } as Source["numbers"];
}

/** Links to one post can differ in what comes after the "?", which only says where they were copied. */
export function idOf(url: string) {
  const { host, pathname, search } = new URL(url);
  const isPlain = /(^|\.)(linkedin|x|twitter)\.com$/.test(host);
  const address =
    host.replace(/^www\./, "") + pathname.replace(/\/$/, "") + (isPlain ? "" : search);
  return createHash("sha256").update(address).digest("hex").slice(0, 16);
}

function networkOf(url: string) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  if (/(^|\.)linkedin\.com$/.test(host)) return "LinkedIn";
  if (/^(mobile\.)?(x|twitter)\.com$/.test(host)) return "X";
  if (host === "news.ycombinator.com") return "Hacker News";
  if (/(^|\.)reddit\.com$/.test(host)) return "Reddit";
  return host;
}
