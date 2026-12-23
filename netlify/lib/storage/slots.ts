/** Daily limits that hold even when many requests arrive at the same moment. */
import { createHmac, randomBytes } from "node:crypto";
import type { getStore } from "@netlify/blobs";

const DAY = 24 * 60 * 60 * 1000;

type Store = ReturnType<typeof getStore>;

export type Limits = ReturnType<typeof openLimits>;

/** Until every daily limit starts over, at midnight UTC. */
export const secondsLeftToday = () => Math.ceil((DAY - (Date.now() % DAY)) / 1000);

/** Today's limits, kept in a store under daily/<day>/ and deleted once the day is over. */
export function openLimits(store: Store) {
  const today = () => `daily/${new Date().toISOString().slice(0, 10)}`;

  return {
    /**
     * Takes one of a limit's slots, or returns null if they're all taken. Each slot is its own
     * entry that can only be created once, so two requests can't take the same one.
     */
    async takeSlot(limit: string, slots: number) {
      const prefix = `${today()}/${limit}`;
      const { blobs } = await store.list({ prefix: `${prefix}/` });
      const taken = new Set(blobs.map(({ key }) => key));
      for (let number = 1; number <= slots; number++) {
        const key = `${prefix}/${number}`;
        if (taken.has(key)) continue;
        const { modified } = await store.set(key, "", { onlyIfNew: true });
        if (modified) return { number, giveBack: () => store.delete(key) };
      }
      return null;
    },

    /**
     * Stands in for a network address, so that one visitor can be limited without keeping who
     * they are. It's scrambled with a random salt kept under the day's prefix, so once that day's
     * entries are deleted it can't be turned back into the address.
     */
    async nameAddress(ip: string) {
      const key = `${today()}/salt`;
      await store.set(key, randomBytes(32).toString("hex"), { onlyIfNew: true });
      const salt = await store.get(key, { type: "text" });
      // One home or server usually has a whole /64 of IPv6 addresses, so those count as one.
      const network = ip.includes(":") ? expandIPv6(ip).slice(0, 4).join(":") : ip;
      return createHmac("sha256", salt).update(network).digest("hex");
    },

    /** Deletes the limits and salts of finished days. */
    async clearOldDays() {
      const { blobs } = await store.list({ prefix: "daily/" });
      const old = blobs.filter(({ key }) => !key.startsWith(`${today()}/`));
      await Promise.all(old.map(({ key }) => store.delete(key)));
    },
  };
}

/** All eight parts of an IPv6 address, with the ones "::" leaves out filled in. */
function expandIPv6(ip: string) {
  const [start, end = ""] = ip.toLowerCase().split("::");
  const parts = (text: string) => text.split(":").filter(Boolean);
  const [first, last] = [parts(start), parts(end)];
  const missing = Array(Math.max(0, 8 - first.length - last.length)).fill("0");
  return [...first, ...missing, ...last].map((part) => part.replace(/^0+(?=.)/, ""));
}
