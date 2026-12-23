/**
 * Copies the live site's data to the vault, locked.
 *
 *   snapshots/<time>.age          one night: every small entry, and a list of the large ones
 *   large/<month>/<copy>.age      a picture, or part of a video
 *
 * Large entries are copied afresh each month, into that month's folder. So the bucket can delete by
 * age alone: a copy that a snapshot needs is never older than a month more than the snapshot.
 *
 * Netlify stops a scheduled function after 30 seconds. So this can be run again and again: each run
 * does what the ones before it didn't get to.
 */
import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { eachOf } from "../each-of.ts";
import { isLarge, isSkipped, storesToBackUp } from "./contents.ts";
import { type Entry, lock, packSnapshot } from "./snapshot.ts";
import type { Vault } from "./vault.ts";

const READS_AT_ONCE = 25;
/** Each holds up to 4 MB in memory, twice. */
const COPIES_AT_ONCE = 4;

interface Found {
  store: string;
  key: string;
  etag: string;
}

const open = (name: string) => getStore({ name, consistency: "strong" });

/** Changes when the entry does. It's a hash, so that the vault's names say nothing about what's inside. */
const copyOf = ({ store, key, etag }: Found) =>
  createHash("sha256")
    .update(JSON.stringify([store, key, etag]))
    .digest("hex");

const largeName = (copy: string, month: string) => `large/${month}/${copy}.age`;

/** Everything that belongs in a backup now. */
async function findEntries(): Promise<Found[]> {
  const stores = await storesToBackUp();
  const found = await Promise.all(
    stores.map(async (store) => {
      const { blobs } = await open(store).list();
      return blobs
        .filter(({ key }) => !isSkipped(store, key))
        .map(({ key, etag }) => ({ store, key, etag }));
    }),
  );
  return found.flat();
}

/** Null if it was deleted since it was listed. */
async function readEntry(entry: Found): Promise<Entry | null> {
  const { store, key } = entry;
  if (isLarge(store, key)) {
    const found = await open(store).getMetadata(key);
    return found && { store, key, metadata: found.metadata, copy: copyOf(entry) };
  }
  const found = await open(store).getWithMetadata(key, { type: "arrayBuffer" });
  return found && { store, key, metadata: found.metadata, bytes: new Uint8Array(found.data) };
}

async function takeSnapshot(found: Found[], vault: Vault, publicKey: string, now: Date) {
  const entries = await eachOf(found, READS_AT_ONCE, readEntry);
  const takenAt = now.toISOString();
  const snapshot = { takenAt, entries: entries.filter((entry) => entry !== null) };
  await vault.put(`snapshots/${takenAt}.age`, await packSnapshot(snapshot, publicKey));
}

interface Options {
  vault: Vault;
  publicKey: string;
  now?: Date;
  /** When to stop starting new copies, in milliseconds since 1970. */
  until?: number;
}

/** Says how many large entries are left for the next run. At 0, today's backup is complete. */
export async function backUp({ vault, publicKey, now = new Date(), until = Infinity }: Options) {
  const today = now.toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const [found, snapshots, copied] = await Promise.all([
    findEntries(),
    vault.list(`snapshots/${today}`),
    vault.list(`large/${month}/`),
  ]);
  // An empty list would otherwise look like a good backup of nothing.
  if (!found.length) throw new Error("There was nothing to back up, which can't be right.");

  // First, because words matter more than pictures and take seconds.
  if (!snapshots.length) await takeSnapshot(found, vault, publicKey, now);

  const names = new Set(copied);
  const waiting = found
    .filter(({ store, key }) => isLarge(store, key))
    .map((entry) => ({ ...entry, name: largeName(copyOf(entry), month) }))
    .filter(({ name }) => !names.has(name));
  let left = waiting.length;
  await eachOf(waiting, COPIES_AT_ONCE, async ({ store, key, name }) => {
    if (Date.now() >= until) return;
    const bytes = await open(store).get(key, { type: "arrayBuffer" });
    if (bytes) await vault.put(name, await lock(new Uint8Array(bytes), publicKey));
    left--;
  });
  return { left };
}
