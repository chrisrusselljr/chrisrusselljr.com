/**
 * My launches: what I put out, on which day and where, and what I'll post there.
 *
 *   launches    all of them, by id
 *
 * How each one did isn't kept here. report.ts works it out from the site's own counts.
 */
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { z } from "zod";
import { lengthAt, PLACES } from "../../../src/lib/places.ts";
import { pathOf } from "../../../src/lib/projects.ts";
import { PROJECTS } from "../../../src/projects.ts";
import { isLive, type Site } from "../accounts/auth.ts";
import { isImageName, isVideoAddress } from "../posts/images.ts";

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

const isPicture = (address: string) =>
  /^\/images\/[\w.-]+$/.test(address) || isImageName(address.replace(/^\/media\//, ""));

const text = z.string().trim().max(40_000);
/** Changes what's prepared for one place. Whatever is left out stays as it was. */
export const Preparation = z.object({
  launch: z.uuid(),
  place: z.enum(PLACES.map(({ id }) => id)),
  title: text.optional(),
  text: text.optional(),
  /** What I should know while posting, such as facts to use. It's never part of the post. */
  notes: text.optional(),
  video: z
    .union([z.literal(""), z.string().refine(isVideoAddress, "Use a video that's on this site.")])
    .optional(),
  pictures: z
    .array(z.string().refine(isPicture, "Use pictures that are on this site."))
    .max(8)
    .optional(),
  /** The savedAt of what this replaces, if there was anything. It stops overwrites. */
  replaces: z.string().max(40).optional(),
});
export type Preparation = z.infer<typeof Preparation>;

export const Removal = z.object({ id: z.uuid() });

/** What's prepared for one place. I copy it and post it there myself. */
export interface Prepared {
  title: string;
  text: string;
  notes: string;
  video: string;
  pictures: string[];
  savedAt: string;
}
export interface Launch extends Required<Plan> {
  /** By place. One that I stop planning for keeps its post, in case I change my mind. */
  posts: Record<string, Prepared>;
}

/** Something about a launch that can be fixed. The message is shown as it is. */
export class LaunchError extends Error {}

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

    async save({ id: given, ...plan }: Plan) {
      const id = given ?? randomUUID();
      await change((launches) => {
        if (given && !launches[given]) throw new LaunchError("There's no launch with that id.");
        const next = { ...launches, [id]: { ...plan, id, posts: launches[id]?.posts ?? {} } };
        const newest = Object.entries(next).sort(([, a], [, b]) => b.day.localeCompare(a.day));
        return Object.fromEntries(newest.slice(0, MAX_LAUNCHES));
      });
      return id;
    },

    /** An app can't write for a place that only takes what people wrote themselves. */
    async prepare({ launch: id, place, replaces, ...changes }: Preparation, isApp = false) {
      const savedAt = new Date().toISOString();
      await change((launches) => {
        const launch = launches[id];
        if (!launch) throw new LaunchError("There's no launch with that id.");
        const before = launch.posts[place];
        if (before?.savedAt !== replaces) {
          throw new LaunchError("This post changed since you read it. Read it again first.");
        }
        checkPost(launch, place, changes, isApp);
        const empty = { title: "", text: "", notes: "", video: "", pictures: [] };
        const post = { ...empty, ...before, ...changes, savedAt };
        return { ...launches, [id]: { ...launch, posts: { ...launch.posts, [place]: post } } };
      });
      return savedAt;
    },

    remove: (id: string) => change(({ [id]: _gone, ...rest }) => rest),
  };
}

function checkPost(
  { places, project }: Launch,
  id: string,
  { title, text }: Pick<Preparation, "title" | "text">,
  isApp: boolean,
) {
  const place = PLACES.find((place) => place.id === id)!;
  if (!places.includes(id)) throw new LaunchError(`This launch isn't planned for ${place.name}.`);
  if (isApp && place.isByHand && (title || text)) {
    throw new LaunchError(
      `${place.name} doesn't allow AI-written posts. Put facts in notes instead, not sentences to copy.`,
    );
  }
  if (title && !place.title) throw new LaunchError(`A post on ${place.name} has no title.`);
  for (const [field, value] of [
    [place.title, title],
    [place.text, text],
  ] as const) {
    const length = lengthAt(place, value ?? "");
    if (field && length > field.max) {
      throw new LaunchError(
        `${field.name} on ${place.name} can have ${field.max} characters, and this has ${length}.`,
      );
    }
  }
  // Without its tag, a visit from an app can't be told apart from any other.
  const page = pathOf(PROJECTS.find(({ slug }) => slug === project)!);
  for (const [link] of (text ?? "").matchAll(/https?:\/\/[^\s)\]]+/g)) {
    if (link.includes(page) && !link.includes(`utm_source=${id}`)) {
      throw new LaunchError(`Use this place's own link, which ends in ?utm_source=${id}.`);
    }
  }
}
