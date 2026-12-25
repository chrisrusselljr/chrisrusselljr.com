/**
 * The site's stores in Netlify Blobs. A preview's code can reach the live ones, so everything opens
 * its store here, and previews and tests get their own.
 */
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";

/** Whatever says which deploy is running. */
export type Site = Pick<Context, "deploy">;
export type Store = ReturnType<typeof getStore>;

export const isLive = (site: Site) => site.deploy?.context === "production";

/** Asking for thousands of entries in the same moment would run out of connections, and fail. */
const AT_ONCE = 100;
let running = 0;
const waiting: (() => void)[] = [];

/** Fetches, once fewer than AT_ONCE others are still going. */
const fetchInTurn: typeof fetch = async (...request) => {
  if (running < AT_ONCE) running++;
  else await new Promise<void>((start) => waiting.push(start));
  try {
    return await fetch(...request);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
};

export const openStore = (site: Site, name: string): Store =>
  getStore({
    name: isLive(site) ? name : `${name}-preview`,
    consistency: "strong",
    fetch: fetchInTurn,
  });

/** Changes one entry, and tries again if another change got in first. */
export async function changeEntry<T>(store: Store, key: string, empty: T, edit: (value: T) => T) {
  for (let tries = 0; tries < 5; tries++) {
    const entry = await store.getWithMetadata(key, { type: "json" });
    const condition = entry?.etag ? { onlyIfMatch: entry.etag } : { onlyIfNew: true as const };
    const { modified } = await store.setJSON(key, edit(entry?.data ?? empty), condition);
    if (modified) return;
  }
  throw new Error(`${key} kept changing.`);
}
