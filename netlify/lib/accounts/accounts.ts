/**
 * The people who can sign in, in Netlify Blobs. Nobody can sign themselves up: there's me, and
 * whoever I send an invite link.
 *
 *   people/<id>                           a name, a role and their passkeys
 *   sessions/<person>/<expires>_<hash>    one signed-in browser
 *   invites/<hash>                        a link I've sent that hasn't been used
 *   used/<expires>_<id>                   things that only work once, and have been used
 *   password/<host>                       which GUESTBOOK_KEY I've used, and whether I turned it off
 *   signing-secret                        half of what signs tokens. lib/accounts/auth.ts has the other half
 *   activity/<time>_<id>                  who did what. lib/accounts/activity.ts explains it
 *
 * Blobs has no transactions, so every change here is a single entry, written only if nobody else
 * has changed it since it was read.
 */
import { randomBytes } from "node:crypto";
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
 *   draft       write, edit and delete posts that aren't public
 *   publish     put posts on the site, and take them off
 *   moderate    delete and bring back guestbook notes and replies, block agents, and say who may reply
 *   security    see who and what can get in, but never change it. Only I have this
 */
export const RIGHTS = ["draft", "publish", "moderate", "security"] as const;
export type Right = (typeof RIGHTS)[number];

const RIGHTS_OF: Record<Role, readonly Right[]> = {
  owner: RIGHTS,
  admin: ["draft", "publish", "moderate"],
  writer: ["draft"],
};
export const rightsOf = ({ role }: Pick<Person, "role">) => RIGHTS_OF[role];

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

interface SignedInWith {
  by: Way;
  /** Which passkey, so the account page can point it out. */
  passkey?: string;
}
interface Session extends SignedInWith {
  createdAt: string;
}

export interface Person {
  id: string;
  name: string;
  role: Role;
  createdAt: string;
  passkeys: Passkey[];
  /** When a link last replaced their passkeys. Nothing they allowed before that counts. */
  replacedAt?: number;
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

const newSigningSecret = () => randomBytes(32).toString("base64url");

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

    async addSession(person: string, expires: number, hash: string, how: SignedInWith) {
      const session: Session = { createdAt: new Date().toISOString(), ...how };
      await blobs.setJSON(sessionKey(person, expires, hash), session);
    },
    findSession: (person: string, expires: number, hash: string): Promise<Session | null> =>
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
    /** Removes every link for someone, so that an older one can't undo a newer one. */
    async removeInvitesFor(person: string) {
      const invites = await readAll<Invite>("invites/");
      const theirs = invites.filter((invite) => invite.person === person);
      await removeAll(theirs.map(({ key }) => `invites/${key}`));
    },
    async listInvites() {
      const invites = await readAll<Invite>("invites/");
      return invites.filter(({ expires }) => expires > Date.now());
    },

    /** Uses up something that only works once. False if it already has been. */
    async useOnce(id: string, expires: number) {
      const key = `used/${expires}_${id}`;
      if ((await blobs.get(key, { type: "text" })) !== null) return false;
      const { modified } = await blobs.set(key, "used", { onlyIfNew: true }); // settles a tie
      return modified;
    },

    /** What's known about my password on this host, by its hash. A new password starts afresh. */
    async findPassword(host: string, hash: string): Promise<{ isOff: boolean } | null> {
      const found = await blobs.get(`password/${host}`, { type: "json" });
      return found?.hash === hash ? found : null;
    },
    /**
     * Notes that a new password has been used. Never turns one that's off back on. Replacing the
     * signing secret ends what the old password signed, even on older deploys that still have it.
     */
    async usedPassword(host: string, hash: string) {
      const entry = await blobs.getWithMetadata(`password/${host}`, { type: "json" });
      if (entry?.data.hash === hash) return;
      if (entry) await blobs.set("signing-secret", newSigningSecret());
      const condition = entry?.etag ? { onlyIfMatch: entry.etag } : { onlyIfNew: true as const };
      await blobs.setJSON(`password/${host}`, { hash, isOff: false }, condition);
    },
    switchPassword: (host: string, hash: string, isOff: boolean) =>
      blobs.setJSON(`password/${host}`, { hash, isOff }),

    /** Random, made the first time it's needed, and never shown to anyone. */
    async signingSecret(): Promise<string> {
      const read = () => blobs.get("signing-secret", { type: "text" });
      const found = await read();
      if (found) return found;
      await blobs.set("signing-secret", newSigningSecret(), { onlyIfNew: true });
      return (await read())!; // another request may have made it first
    },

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
