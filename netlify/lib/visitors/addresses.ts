/**
 * Email addresses that people chose to leave with a note or a reply, for me alone.
 *
 * Each is kept under emails/<id>, apart from the note or reply with that id. So nothing that reads
 * notes and replies, for the site or for an AI agent, can show an address by mistake.
 */
import type { getStore } from "@netlify/blobs";

type Store = ReturnType<typeof getStore>;

const PREFIX = "emails/";

export function openAddresses(store: Store) {
  return {
    async keepAddress(id: string, email: string) {
      await store.set(PREFIX + id, email);
    },

    async forgetAddress(id: string) {
      await store.delete(PREFIX + id);
    },

    /** Every address, with the id of the note or reply it came with. */
    async listAddresses() {
      const { blobs } = await store.list({ prefix: PREFIX });
      return Promise.all(
        blobs.map(async ({ key }) => ({
          id: key.slice(PREFIX.length),
          email: await store.get(key, { type: "text" }),
        })),
      );
    },
  };
}
