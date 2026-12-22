/**
 * The people who can sign in, in Netlify Blobs. Nobody can sign themselves up: there's me, and
 * whoever I send an invite link.
 *
 *   people/<id>                           a name, a role and their passkeys
 *   sessions/<person>/<expires>_<hash>    one signed-in browser
 *   invites/<hash>                        a link I've sent that hasn't been used
 *   used/<expires>_<id>                   things that only work once, and have been used
 *   password-off/<host>                   which GUESTBOOK_KEY I've turned off, now I have a passkey
 *   activity/<time>_<id>                  who did what. lib/activity.ts explains it
 *
 * Blobs has no transactions, so every change here is a single entry, written only if nobody else
 * has changed it since it was read.
 */
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";

/**
 *   owner     me. The only one who can let people in, change them or remove them
 *   admin     can publish, and look after the guestbook and replies
 *   writer    can write drafts and see everything, but can't change the public site
 */
export type Role = "owner" | "admin" | "writer";

/**
 * What someone can do besides reading, which everyone here can. An app gets some of its person's.
 *
 *   draft       write and edit posts that aren't public
 *   publish     put posts on the site, take them off, and delete drafts
 *   moderate    delete guestbook notes and replies, block agents, and say who may reply
 */
export const RIGHTS = ["draft", "publish", "moderate"] as const;
export type Right = (typeof RIGHTS)[number];

export const rightsOf = ({ role }: Pick<Person, "role">): readonly Right[] =>
  role === "writer" ? ["draft"] : RIGHTS;

/** The id of my own account. Everyone else's is random. */
export const OWNER_ID = "owner";

export interface Passkey {
  id: string;
  /** The half that isn't secret. The other half never leaves the device. */
  publicKey: string;
  counter: number;
  transports?: string[];
  /** The site it was made for. One made on a preview can't work anywhere else. */
  host: string;
  label: string;
  createdAt: string;
  usedAt?: string;
}

/** How someone signed in. Only I have a password, and only until I turn it off. */
export type Way = "passkey" | "password";

export interface Person {
  id: string;
  name: string;
  role: Role;
  createdAt: string;
  passkeys: Passkey[];
}

export interface Invite {
  name: string;
  role: Role;
  /** Who it's for. A new person's id is chosen when I invite them. */
  person: string;
  /** Set when it's for someone who lost their passkeys, and replaces the ones they had. */
  isReset: boolean;
  expires: number;
}

const DAY = 24 * 60 * 60 * 1000;
const ACTIVITY_DAYS = 180;

/** Previews get their own store, so nobody let in to a preview is let in to the live site. */
export function openAccountBlobs(site: Pick<Context, "deploy">) {
  const isLive = site.deploy?.context === "production";
  return getStore({ name: isLive ? "accounts" : "accounts-preview", consistency: "strong" });
}

export function openAccounts(site: Pick<Context, "deploy">) {
  const blobs = openAccountBlobs(site);

  async function keys(prefix: string) {
    const { blobs: entries } = await blobs.list({ prefix });
    return entries.map(({ key }) => key);
  }
  const removeAll = (found: string[]) => Promise.all(found.map((key) => blobs.delete(key)));

  async function readAll<T>(prefix: string) {
    const found = await keys(prefix);
    const items = await Promise.all(
      found.map(async (key) => {
        const item: T | null = await blobs.get(key, { type: "json" });
        return item && { ...item, key: key.slice(prefix.length) };
      }),
    );
    return items.filter((item) => item !== null);
  }

  const sessionKey = (person: string, expires: number, hash: string) =>
    `sessions/${person}/${expires}_${hash}`;

  return {
    get: (id: string): Promise<Person | null> => blobs.get(`people/${id}`, { type: "json" }),

    /** Me first, then everyone else by name. */
    async list(): Promise<Person[]> {
      const people = await readAll<Person>("people/");
      const rank = (person: Person) => (person.id === OWNER_ID ? "0" : `1${person.name}`);
      return people.sort((a, b) => rank(a).localeCompare(rank(b)));
    },

    /** Adds someone, unless they're already there. */
    async add(person: Person) {
      const { modified } = await blobs.setJSON(`people/${person.id}`, person, { onlyIfNew: true });
      return modified;
    },

    /** Changes someone, and tries again if another change got in first. Null if they're gone. */
    async change(id: string, edit: (person: Person) => Person): Promise<Person | null> {
      for (let tries = 0; tries < 5; tries++) {
        const entry = await blobs.getWithMetadata(`people/${id}`, { type: "json" });
        if (!entry?.etag) return null;
        const next = edit(entry.data);
        const { modified } = await blobs.setJSON(`people/${id}`, next, { onlyIfMatch: entry.etag });
        if (modified) return next;
      }
      throw new Error("That account kept changing.");
    },

    /** Removes someone. Their sessions and apps stop with them, because both look them up. */
    async remove(id: string) {
      await blobs.delete(`people/${id}`);
      await removeAll(await keys(`sessions/${id}/`));
    },

    async addSession(person: string, expires: number, hash: string, by: Way) {
      const session = { createdAt: new Date().toISOString(), by };
      await blobs.setJSON(sessionKey(person, expires, hash), session);
    },
    findSession: (
      person: string,
      expires: number,
      hash: string,
    ): Promise<{ createdAt: string; by: Way } | null> =>
      blobs.get(sessionKey(person, expires, hash), { type: "json" }),
    endSession: (person: string, expires: number, hash: string) =>
      blobs.delete(sessionKey(person, expires, hash)),
    async endSessions(person: string, except?: string) {
      const found = await keys(`sessions/${person}/`);
      await removeAll(found.filter((key) => !except || !key.endsWith(`_${except}`)));
    },

    addInvite: (hash: string, invite: Invite) => blobs.setJSON(`invites/${hash}`, invite),
    async findInvite(hash: string): Promise<Invite | null> {
      const invite: Invite | null = await blobs.get(`invites/${hash}`, { type: "json" });
      return invite && invite.expires > Date.now() ? invite : null;
    },
    removeInvite: (hash: string) => blobs.delete(`invites/${hash}`),
    async listInvites() {
      const invites = await readAll<Invite>("invites/");
      return invites.filter(({ expires }) => expires > Date.now());
    },

    /** Uses up something that only works once. False if it already has been. */
    async useOnce(id: string, expires: number) {
      const { modified } = await blobs.set(`used/${expires}_${id}`, "", { onlyIfNew: true });
      return modified;
    },

    /** Whether I've turned this password off here. Setting a new one turns it back on. */
    async isPasswordOff(host: string, passwordHash: string) {
      return (await blobs.get(`password-off/${host}`, { type: "text" })) === passwordHash;
    },
    turnOffPassword: (host: string, passwordHash: string) =>
      blobs.set(`password-off/${host}`, passwordHash),

    /** Deletes what has expired. Nothing depends on this: old entries are refused anyway. */
    async clearOld() {
      const now = Date.now();
      const expires = (key: string) => Number(key.split("/").pop()!.split("_")[0]);
      const [sessions, used, invites, activity] = await Promise.all([
        keys("sessions/"),
        keys("used/"),
        readAll<Invite>("invites/"),
        keys("activity/"),
      ]);
      const oldest = new Date(now - ACTIVITY_DAYS * DAY).toISOString();
      await removeAll([
        ...[...sessions, ...used].filter((key) => expires(key) < now),
        ...invites.filter((invite) => invite.expires < now).map(({ key }) => `invites/${key}`),
        ...activity.filter((key) => key.slice("activity/".length) < oldest),
      ]);
    },
  };
}
