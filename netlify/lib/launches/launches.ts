/**
 * My launches: what I put out, on which day and where.
 *
 *   launches    all of them, by id
 *
 * How each one did isn't kept here. report.ts works it out from the site's own counts.
 */
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { z } from "zod";
import { PLACES } from "../../../src/lib/places.ts";
import { PROJECTS } from "../../../src/projects.ts";
import { isLive, type Site } from "../accounts/auth.ts";

const KEY = "launches";
const MAX_LAUNCHES = 200;
/** The furthest from today that a launch can be. Results are only worked out this far back. */
export const FURTHEST_DAYS = 365;

const daysFromToday = (day: string) => Math.abs(Date.now() - Date.parse(day)) / 86_400_000;

export const Plan = z.object({
  /** Leave it out for a new launch. */
  id: z.uuid().optional(),
  project: z
    .string()
    .refine((slug) => PROJECTS.some((project) => project.slug === slug), "Pick a project."),
  day: z.iso
    .date("Pick a day.")
    .refine((day) => daysFromToday(day) < FURTHEST_DAYS, "Pick a day within a year of today."),
  places: z
    .array(z.enum(PLACES.map(({ id }) => id)))
    .min(1, "Pick at least one place.")
    .max(PLACES.length)
    .transform((places) => [...new Set(places)]),
});
export type Plan = z.infer<typeof Plan>;
export type Launch = Required<Plan>;

type Saved = Record<string, Launch>;

/** Previews get their own store, so testing never touches the real ones. */
export function openLaunches(site: Site) {
  const store = getStore({
    name: isLive(site) ? "launches" : "launches-preview",
    consistency: "strong",
  });

  /** Changes them, and tries again if another change got in first. */
  async function change(edit: (launches: Saved) => Saved) {
    for (let tries = 0; tries < 5; tries++) {
      const entry = await store.getWithMetadata(KEY, { type: "json" });
      const condition = entry?.etag ? { onlyIfMatch: entry.etag } : { onlyIfNew: true as const };
      const { modified } = await store.setJSON(KEY, edit(entry?.data ?? {}), condition);
      if (modified) return;
    }
    throw new Error("The launches kept changing.");
  }

  return {
    /** Newest first. */
    async list(): Promise<Launch[]> {
      const saved: Saved = (await store.get(KEY, { type: "json" })) ?? {};
      return Object.values(saved).sort((a, b) => b.day.localeCompare(a.day));
    },

    async save({ id = randomUUID(), ...plan }: Plan) {
      await change((launches) => {
        const next = { ...launches, [id]: { id, ...plan } };
        const newest = Object.entries(next).sort(([, a], [, b]) => b.day.localeCompare(a.day));
        return Object.fromEntries(newest.slice(0, MAX_LAUNCHES));
      });
      return id;
    },

    remove: (id: string) => change(({ [id]: _gone, ...rest }) => rest),
  };
}
