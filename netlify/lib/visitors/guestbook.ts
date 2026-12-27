/**
 * Where notes are kept: one JSON entry per note in Netlify Blobs.
 *
 *   notes/<time>_<id>    a note
 *   emails/<id>          an address someone left with their note. lib/visitors/addresses.ts explains it
 *   owners/...           whose Google account a note came from. lib/visitors/owners.ts explains it
 *   deleted/...          notes deleted in the last 30 days. lib/storage/trash.ts explains it
 *   daily/<day>/...      what has been used of each daily limit. lib/storage/slots.ts explains it
 */
import { randomUUID } from "node:crypto";
import { refreshCache } from "../http/cache.ts";
import { openLimits } from "../storage/slots.ts";
import { openStore, type Site } from "../storage/store.ts";
import { openTrash } from "../storage/trash.ts";
import { openAddresses } from "./addresses.ts";
import { openOwners } from "./owners.ts";

export interface Note {
  name: string;
  message: string;
  createdAt: string;
  /** The company whose AI agent wrote it, when lib/agents/signature.ts could prove that. */
  verifiedAs?: string;
  /** Whether they signed in with Google, so the name is the one on their account. */
  signedIn?: boolean;
}

/** Marks the cached copy of the notes, so that adding or deleting one can clear it. */
export const GUESTBOOK_TAG = "guestbook";

const PREFIX = "notes/";

/** Previews get their own store, so testing never touches the live notes. */
export function openGuestbook(context: Site) {
  const store = openStore(context, "guestbook");
  const trash = openTrash(store, PREFIX);
  const owners = openOwners(store);

  return {
    /** Newest first. Ids start with an ISO date, so sorting them sorts by time. */
    async list(limit: number) {
      const { blobs } = await store.list({ prefix: PREFIX });
      const keys = blobs
        .map((blob) => blob.key)
        .sort()
        .reverse()
        .slice(0, limit);

      const notes = await Promise.all(
        keys.map(async (key) => {
          const note: Note | null = await store.get(key, { type: "json" });
          return note && { id: key.slice(PREFIX.length), ...note };
        }),
      );
      return notes.filter((note) => note !== null);
    },

    /** The day of every note, which its id starts with. */
    async listDays() {
      const { blobs } = await store.list({ prefix: PREFIX });
      return blobs.map(({ key }) => key.slice(PREFIX.length).slice(0, 10));
    },

    find: (id: string): Promise<Note | null> => store.get(PREFIX + id, { type: "json" }),

    async add(note: Note) {
      const id = `${note.createdAt}_${randomUUID()}`;
      await store.setJSON(PREFIX + id, note);
      await refreshCache(GUESTBOOK_TAG);
      return { id, ...note };
    },

    /** Says whether there was a note to delete. */
    async remove(id: string) {
      await store.delete(`emails/${id}`);
      await owners.forgetOwner(id);
      const existed = await trash.moveIn(PREFIX + id);
      await refreshCache(GUESTBOOK_TAG);
      return existed;
    },

    /** Deletes something for its writer, and keeps no copy. */
    async erase(id: string) {
      await store.delete(PREFIX + id);
      await store.delete(`emails/${id}`);
      await owners.forgetOwner(id);
      await refreshCache(GUESTBOOK_TAG);
    },

    listDeleted: () => trash.list<Note>(),
    emptyTrash: trash.empty,

    async putBack(id: string) {
      const isBack = await trash.putBack(id);
      await refreshCache(GUESTBOOK_TAG);
      return isBack;
    },

    ...openAddresses(store),
    ...owners,
    ...openLimits(store),
  };
}
