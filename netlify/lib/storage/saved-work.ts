/**
 * Saves what was worked out from many entries, so that the next time only the changed ones are read.
 * Listing a store gives each entry's etag, which changes with it, so nothing out of date is used.
 */
import { createHash } from "node:crypto";
import type { Store } from "./store.ts";

export interface Listed {
  key: string;
  etag: string;
}

/** Reading this many again takes no longer than saving would. */
const FEW = 20;

type Saved<T> = Record<string, { version: string; result: T }>;

const versionOf = (entries: Listed[]) =>
  createHash("sha256")
    .update(
      entries
        .map(({ key, etag }) => `${key} ${etag}`)
        .sort()
        .join("\n"),
    )
    .digest("base64url");

/**
 * Works something out for each wanted group of entries, unless it's saved and none of them changed.
 * What's saved for a group goes once the group does, the next time this runs. The name of what's saved should change with what
 * `workOut` returns.
 */
export async function workOutOnce<T>(
  store: Store,
  name: string,
  listing: Promise<Map<string, Listed[]>>,
  isWanted: (group: string) => boolean,
  workOut: (keys: string[]) => Promise<T>,
) {
  const [saved, groups] = await Promise.all([
    store.get(name, { type: "json" }) as Promise<Saved<T> | null>,
    listing,
  ]);
  const results = new Map<string, T>();
  const next: Saved<T> = {};
  let read = 0;
  await Promise.all(
    [...groups].map(async ([group, entries]) => {
      const before = saved?.[group];
      if (!isWanted(group)) {
        if (before) next[group] = before;
        return;
      }
      const version = versionOf(entries);
      if (before?.version !== version) read += entries.length;
      next[group] =
        before?.version === version
          ? before
          : { version, result: await workOut(entries.map(({ key }) => key)) };
      results.set(group, next[group].result);
    }),
  );
  const isGone = (group: string) => !groups.has(group);
  if (read > FEW || Object.keys(saved ?? {}).some(isGone)) await store.setJSON(name, next);
  return results;
}
