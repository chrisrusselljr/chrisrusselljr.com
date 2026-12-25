/**
 * What goes into a backup. Everything does unless it's listed here, so a store or a kind of entry
 * that's added later is never forgotten.
 */
import { listStores } from "@netlify/blobs";

/**
 * The first only says how the jobs are running now, which would be wrong after a restore. The second is
 * a copy of what GitHub says, and the third is worked out from the stats.
 */
const SKIPPED_STORES = ["jobs", "releases", "summaries"];

const SKIPPED: Record<string, string[]> = {
  // Anything that lets someone in. Restoring these could bring back access I had taken away, so
  // after a full restore everyone signs in again and apps are connected again.
  accounts: ["sessions/", "invites/", "used/", "signing-secret"],
  // Lets the site read my Search Console. A button connects it again.
  growth: ["search"],
  // Parts of videos that are still arriving, and the apps and access tokens that can get in.
  blog: ["uploads/", "connections/"],
};

/** Daily limits. Their salts must be gone the next day, or visitors' addresses could be worked out. */
const SKIPPED_EVERYWHERE = ["daily/"];

/** Too large to copy every night. They never change once they're there, so one copy will do. */
const LARGE: Record<string, string[]> = { blog: ["images/", "published-images/", "videos/"] };

const startsWithAny = (key: string, prefixes: string[] = []) =>
  prefixes.some((prefix) => key.startsWith(prefix));

export const isSkipped = (store: string, key: string) =>
  startsWithAny(key, SKIPPED_EVERYWHERE) || startsWithAny(key, SKIPPED[store]);

export const isLarge = (store: string, key: string) => startsWithAny(key, LARGE[store]);

/** The live site's stores. Previews have their own, which hold nothing worth keeping. */
export async function storesToBackUp() {
  const { stores } = await listStores();
  return stores
    .filter((name) => !name.endsWith("-preview") && !SKIPPED_STORES.includes(name))
    .sort();
}
