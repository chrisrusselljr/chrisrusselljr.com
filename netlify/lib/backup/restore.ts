/** Puts a backup back. scripts/backup.ts runs this on my computer, because only I have the key. */
import type { getStore } from "@netlify/blobs";
import { eachOf } from "../each-of.ts";
import { type Entry, unlock, unpackSnapshot } from "./snapshot.ts";
import type { Vault } from "./vault.ts";

type Store = ReturnType<typeof getStore>;

const AT_ONCE = 8;
const SNAPSHOT = /^snapshots\/(.+)\.age$/;

interface Source {
  vault: Vault;
  privateKey: string;
}

/** When each backup was taken, newest first. */
export async function listSnapshots(vault: Vault) {
  const names = await vault.list("snapshots/");
  return names.flatMap((name) => SNAPSHOT.exec(name)?.[1] ?? []).reverse();
}

export async function readSnapshot({ vault, privateKey }: Source, takenAt: string) {
  return unpackSnapshot(await vault.get(`snapshots/${takenAt}.age`), privateKey);
}

/** Finds a large entry's copy in whichever month's folder has it. Null if none does. */
async function openLarge({ vault, privateKey }: Source) {
  const names = await vault.list("large/");
  const byCopy = new Map(
    names.map((name) => [
      name
        .split("/")
        .pop()!
        .replace(/\.age$/, ""),
      name,
    ]),
  );
  return async (copy: string) => {
    const name = byCopy.get(copy);
    return name ? unlock(await vault.get(name), privateKey) : null;
  };
}

interface Restore extends Source {
  entries: Entry[];
  openStore: (name: string) => Store;
  /** Writes over what's there now. Without it, only what's missing is put back. */
  replace?: boolean;
}

/** Says what happened to each entry. Nothing is ever deleted. */
export async function restore({ entries, openStore, replace = false, ...source }: Restore) {
  const readLarge = await openLarge(source);
  const done = { restored: 0, kept: 0, missing: [] as string[] };
  await eachOf(entries, AT_ONCE, async (entry) => {
    const bytes = "copy" in entry ? await readLarge(entry.copy) : entry.bytes;
    if (!bytes) {
      done.missing.push(`${entry.store}/${entry.key}`);
      return;
    }
    const { modified } = await openStore(entry.store).set(entry.key, new Uint8Array(bytes).buffer, {
      metadata: entry.metadata,
      ...(!replace && { onlyIfNew: true }),
    });
    if (modified) done.restored++;
    else done.kept++;
  });
  return done;
}

/** The entries that a store doesn't hold exactly as the backup does. */
export async function findDifferences({ entries, openStore, ...source }: Omit<Restore, "replace">) {
  const readLarge = await openLarge(source);
  const different = await eachOf(entries, AT_ONCE, async (entry) => {
    const expected = "copy" in entry ? await readLarge(entry.copy) : entry.bytes;
    const store = openStore(entry.store);
    const found = await store.getWithMetadata(entry.key, { type: "arrayBuffer" });
    const isSame =
      expected &&
      found &&
      Buffer.from(expected).equals(Buffer.from(found.data)) &&
      JSON.stringify(found.metadata) === JSON.stringify(entry.metadata);
    return isSame ? [] : [`${entry.store}/${entry.key}`];
  });
  return different.flat();
}
