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

export const openStore = (site: Site, name: string): Store =>
  getStore({ name: isLive(site) ? name : `${name}-preview`, consistency: "strong" });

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
