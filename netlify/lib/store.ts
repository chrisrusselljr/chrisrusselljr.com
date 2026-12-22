/** Where notes are kept: one JSON entry per note in Netlify Blobs. */
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { refreshCache } from "./cache.ts";

export interface Note {
  name: string;
  message: string;
  createdAt: string;
}

/** Marks the cached copy of the notes, so that adding or deleting one can clear it. */
export const GUESTBOOK_TAG = "guestbook";

const PREFIX = "notes/";
const SENT = "messages-sent/";
const AGENT_SLOTS = "agent-messages/";

/** Previews get their own store, so testing never touches the live notes. */
export function openStore(context: Context) {
  const isLive = context.deploy?.context === "production";
  const store = getStore({
    name: isLive ? "guestbook" : "guestbook-preview",
    consistency: "strong",
  });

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

    /** How many notes were left on a day, given as YYYY-MM-DD. */
    async countOn(day: string) {
      const { blobs } = await store.list({ prefix: PREFIX + day });
      return blobs.length;
    },

    async add(note: Note) {
      await store.setJSON(`${PREFIX}${note.createdAt}_${randomUUID()}`, note);
      await refreshCache(GUESTBOOK_TAG);
    },

    async remove(id: string) {
      await store.delete(PREFIX + id);
      await refreshCache(GUESTBOOK_TAG);
    },

    /** Private messages are only counted here. What they say goes to my inbox and nowhere else. */
    async countMessage(sentAt: string) {
      await store.set(`${SENT}${sentAt}_${randomUUID()}`, "");
    },

    async countMessagesOn(day: string) {
      const { blobs } = await store.list({ prefix: SENT + day });
      return blobs.length;
    },

    /**
     * Takes one of the day's slots for messages from AI agents, or returns null if they're
     * all taken. Two agents can't take the same slot, even at the same moment.
     */
    async takeAgentSlot(day: string, slots: number) {
      for (let slot = 1; slot <= slots; slot++) {
        const key = `${AGENT_SLOTS}${day}/${slot}`;
        const { modified } = await store.set(key, "", { onlyIfNew: true });
        if (modified) return { giveBack: () => store.delete(key) };
      }
      return null;
    },
  };
}
