/** A record of who changed what, which I can read at /studio/people/. Kept for 180 days. */
import { randomUUID } from "node:crypto";
import type { Site } from "./auth.ts";
import { openAccountBlobs } from "./accounts.ts";

const PREFIX = "activity/";
const SHOWN = 100;

export interface Activity {
  at: string;
  who: string;
  /** The app that did it for them, if they didn't do it themselves. */
  via?: string;
  /** Finishes the sentence, like "published “Hello”". */
  did: string;
}

/** What was done has been done, so a failure here is logged and nothing more. */
export async function record(site: Site, { who, via, did }: Omit<Activity, "at">) {
  const at = new Date().toISOString();
  const entry: Activity = { at, who, via, did };
  await openAccountBlobs(site)
    .setJSON(`${PREFIX}${at}_${randomUUID()}`, entry)
    .catch((error) => console.error("Couldn't record an activity:", error.message));
}

/** Newest first. Keys start with the time, so sorting them sorts by time. */
export async function listActivity(site: Site) {
  const blobs = openAccountBlobs(site);
  const { blobs: entries } = await blobs.list({ prefix: PREFIX });
  const keys = entries
    .map(({ key }) => key)
    .sort()
    .reverse()
    .slice(0, SHOWN);
  const found = await Promise.all(
    keys.map((key): Promise<Activity | null> => blobs.get(key, { type: "json" })),
  );
  return found.filter((entry) => entry !== null);
}
