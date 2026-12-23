/**
 * Keeps what was deleted for 30 days, so a mistake by me or by Claude can be put right.
 *
 *   deleted/<time>/<key>    the entry that was at <key>
 */
import type { getStore } from "@netlify/blobs";

type Store = ReturnType<typeof getStore>;

const PREFIX = "deleted/";
const DAYS_KEPT = 30;
const SHOWN = 100;

const split = (id: string) => {
  const slash = id.indexOf("/");
  return { deletedAt: id.slice(0, slash), key: id.slice(slash + 1) };
};

/** `folder` is where the entries come from, so nothing else in the store can be moved. */
export function openTrash(store: Store, folder: string) {
  /** Newest first. */
  async function ids() {
    const { blobs } = await store.list({ prefix: PREFIX });
    return blobs
      .map(({ key }) => key.slice(PREFIX.length))
      .filter((id) => split(id).key.startsWith(folder))
      .sort()
      .reverse();
  }

  return {
    /** Moves an entry out of sight. Says whether there was one. */
    async moveIn(key: string) {
      const entry = await store.get(key);
      if (entry === null) return false;
      const copy = `${PREFIX}${new Date().toISOString()}/${key}`;
      await store.set(copy, entry);
      // An edit may have been saved while that was being written.
      const latest = await store.get(key);
      if (latest !== null && latest !== entry) await store.set(copy, latest);
      await store.delete(key);
      return true;
    },

    async list<T>() {
      const entries = await Promise.all(
        (await ids()).slice(0, SHOWN).map(async (id) => {
          const entry: T | null = await store.get(PREFIX + id, { type: "json" });
          return entry && { id, deletedAt: split(id).deletedAt, entry };
        }),
      );
      return entries.filter((entry) => entry !== null);
    },

    /** Puts an entry back where it was. Says whether it was still here. */
    async putBack(id: string) {
      if (!(await ids()).includes(id)) return false;
      const entry = await store.get(PREFIX + id, { type: "json" });
      if (entry === null) return false;
      await store.setJSON(split(id).key, entry, { onlyIfNew: true });
      await store.delete(PREFIX + id);
      return true;
    },

    /** Deletes what's been here for 30 days, and returns the keys it had. */
    async empty() {
      const oldest = new Date(Date.now() - DAYS_KEPT * 24 * 60 * 60 * 1000).toISOString();
      const old = (await ids()).filter((id) => split(id).deletedAt < oldest);
      await Promise.all(old.map((id) => store.delete(PREFIX + id)));
      return old.map((id) => split(id).key);
    },
  };
}
