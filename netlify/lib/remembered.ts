/**
 * Readers who said I can remember them, and people who want new posts by email.
 *
 * Saying yes puts a random id in a cookie. Everything here hangs on that id, so without a yes there
 * is no cookie and nothing in this store. An address is linked to an id only if its owner typed it in.
 *
 *   people/<id>                     someone who said yes, and what they came with
 *   visits/<id>/<day>_<view>        one page they opened, replaced as they get further
 *   linked/<id>/<hash of address>   an address they gave me, and where
 *   subscribers/<hash of address>   someone who asked for new posts by email
 *   daily/<day>/...                 what has been used of each daily limit (lib/slots.ts)
 *
 * The privacy page promises all of this, so change them together.
 */
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { cookie, hashOf, isLive, readCookie, type Site } from "./auth.ts";
import { openReplies } from "./replies.ts";
import { openLimits } from "./slots.ts";
import type { View } from "./stats.ts";
import { openStore } from "./store.ts";
import { checkOptionalEmail, claim, isBot, Rejected } from "./submissions.ts";
import { describeVisitor, type Visitor } from "./visitor.ts";

const COOKIE = "__Host-reader";
/** The notice asks again a little before this. See src/lib/remember.ts. */
const COOKIE_DAYS = 180;
/** How long a visit is kept, and how long after the last one a person is. */
const KEPT_DAYS = 365;
const MAX_VIEWS = 1000;
const SHOWN = 200;

const YES_PER_DAY = { each: 10, all: 300 };
const SUBSCRIBERS_PER_DAY = { each: 5, all: 100 };

const DAY = 86_400_000;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

interface Person extends Visitor {
  city?: string;
  agreedAt: string;
}

export type Visit = Omit<View, "id" | "day"> & Visitor & { at: string; city?: string };

interface Linked {
  email: string;
  /** What they were doing when they gave it, like "a reply". */
  from: string;
  createdAt: string;
}

interface Subscriber {
  email: string;
  createdAt: string;
  /** The page they were on. */
  page?: string;
}

const hashEmail = (email: string) => hashOf(email.toLowerCase());

/** Previews get their own store, so testing never touches real people. */
export function openRemembered(site: Site) {
  const store = getStore({
    name: isLive(site) ? "remembered" : "remembered-preview",
    consistency: "strong",
  });
  const get = <T>(key: string): Promise<T | null> => store.get(key, { type: "json" });

  async function keysOf(prefix: string) {
    const { blobs } = await store.list({ prefix });
    return blobs.map(({ key }) => key);
  }
  async function readAll<T>(keys: string[]) {
    const entries = await Promise.all(keys.map((key) => get<T>(key)));
    return entries.filter((entry) => entry !== null);
  }

  /** Writes something about a person, and takes it back if they were forgotten in the meantime. */
  async function keepFor(person: string, key: string, entry: object, onlyIfNew = false) {
    await store.setJSON(key, entry, { onlyIfNew });
    if (!(await get<Person>(`people/${person}`))) await store.delete(key);
  }

  async function linkedTo(id: string) {
    const links = await readAll<Linked>(await keysOf(`linked/${id}/`));
    return links.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  return {
    find: (id: string) => get<Person>(`people/${id}`),

    async add(person: Person) {
      const id = randomUUID();
      await store.setJSON(`people/${id}`, person);
      return id;
    },

    /** Saves a page view, or a newer copy of one. Someone who's been forgotten stays forgotten. */
    async addVisit(person: string, view: string, day: string, visit: Visit) {
      const keys = await keysOf(`visits/${person}/`);
      const key = `visits/${person}/${day}_${view}`;
      const isNew = !keys.includes(key);
      if (isNew && keys.length >= MAX_VIEWS) return;
      const earlier = isNew ? null : await get<Visit>(key);
      await keepFor(person, key, { ...visit, at: earlier?.at ?? visit.at });
    },

    /** The first note, reply, message or signup with an address is the one that's kept. */
    async link(person: string, email: string, from: string) {
      const linked: Linked = { email, from, createdAt: new Date().toISOString() };
      await keepFor(person, `linked/${person}/${hashEmail(email)}`, linked, true);
    },

    /** Everyone I can remember, most recent first. */
    async list() {
      const keys = await keysOf("");
      const visits = Map.groupBy(
        keys.filter((key) => key.startsWith("visits/")),
        (key) => key.split("/")[1],
      );
      const ids = keys
        .filter((key) => key.startsWith("people/"))
        .map((key) => {
          const id = key.slice("people/".length);
          const days = (visits.get(id) ?? []).map((visit) => visit.split("/")[2].slice(0, 10));
          return { id, views: days.length, days: new Set(days).size, last: days.sort().at(-1) };
        })
        .sort((a, b) => (b.last ?? "").localeCompare(a.last ?? ""))
        .slice(0, SHOWN);
      const people = await Promise.all(
        ids.map(async ({ id, ...counts }) => {
          const person = await get<Person>(`people/${id}`);
          if (!person) return null;
          const hasLink = keys.some((key) => key.startsWith(`linked/${id}/`));
          const emails = hasLink ? (await linkedTo(id)).map(({ email }) => email) : [];
          return { id, ...person, ...counts, emails };
        }),
      );
      return people.filter((person) => person !== null);
    },

    /** Everything kept about one person, or null if there's nobody with that id. */
    async history(id: string) {
      const person = await get<Person>(`people/${id}`);
      if (!person) return null;
      const [visits, emails] = await Promise.all([
        keysOf(`visits/${id}/`).then((keys) => readAll<Visit>(keys)),
        linkedTo(id),
      ]);
      visits.sort((a, b) => b.at.localeCompare(a.at));
      return { ...person, emails, visits };
    },

    /** Deletes everything kept under someone's cookie. */
    async forget(id: string) {
      // The person goes first, so that a page still open can't add to them.
      await store.delete(`people/${id}`);
      const keys = [...(await keysOf(`visits/${id}/`)), ...(await keysOf(`linked/${id}/`))];
      await Promise.all(keys.map((key) => store.delete(key)));
    },

    /** Every address that someone's history is linked to. */
    async listLinks() {
      return Promise.all(
        (await keysOf("linked/")).map(async (key) => {
          const [, person] = key.split("/");
          return { person, id: key.slice("linked/".length), ...(await get<Linked>(key)) };
        }),
      );
    },

    /** Takes an address off everyone's history. */
    async unlink(email: string) {
      const keys = await keysOf("linked/");
      const wanted = keys.filter((key) => key.endsWith(`/${hashEmail(email)}`));
      await Promise.all(wanted.map((key) => store.delete(key)));
    },

    async addSubscriber(subscriber: Subscriber) {
      const key = `subscribers/${hashEmail(subscriber.email)}`;
      await store.setJSON(key, subscriber, { onlyIfNew: true });
    },

    async listSubscribers() {
      return Promise.all(
        (await keysOf("subscribers/")).map(async (key) => ({
          id: key.slice("subscribers/".length),
          ...(await get<Subscriber>(key)),
        })),
      );
    },

    forgetSubscriber: (id: string) => store.delete(`subscribers/${id}`),
    forgetSubscribed: (email: string) => store.delete(`subscribers/${hashEmail(email)}`),

    /** Deletes visits after a year, people a year after their last one, and anything left of them. */
    async clearOld() {
      const oldest = dayOf(Date.now() - KEPT_DAYS * DAY);
      const keys = await keysOf("visits/");
      const isOld = (key: string) => key.split("/")[2].slice(0, 10) < oldest;
      const recent = new Set(keys.filter((key) => !isOld(key)).map((key) => key.split("/")[1]));
      await Promise.all(keys.filter(isOld).map((key) => store.delete(key)));
      for (const key of await keysOf("people/")) {
        const id = key.slice("people/".length);
        if (recent.has(id)) continue;
        const person = await get<Person>(key);
        if (person && person.agreedAt.slice(0, 10) < oldest) await this.forget(id);
      }
      // People are listed last, so that someone who says yes right now isn't taken for a leftover.
      const theirs = [...(await keysOf("visits/")), ...(await keysOf("linked/"))];
      const people = new Set((await keysOf("people/")).map((key) => key.split("/")[1]));
      const orphans = theirs.filter((key) => !people.has(key.split("/")[1]));
      await Promise.all(orphans.map((key) => store.delete(key)));
    },

    ...openLimits(store),
  };
}

/** The browser asks sites not to track it. */
export const saysNo = (request: Request) =>
  request.headers.get("sec-gpc") === "1" || request.headers.get("dnt") === "1";

/** The id in someone's cookie, if they have one and are still remembered. */
export async function findReader(request: Request, site: Site) {
  const id = readCookie(request, COOKIE);
  if (!id || !/^[\da-f-]{36}$/.test(id)) return null;
  return (await openRemembered(site).find(id)) && id;
}

/** Remembers someone who said yes, and returns their cookie. Saying yes again keeps their history. */
export async function remember(request: Request, context: Context) {
  const remembered = openRemembered(context);
  let id = await findReader(request, context);
  if (!id) {
    await claim(remembered, "yes", YES_PER_DAY, context);
    const city = context.geo?.city;
    const agreedAt = new Date().toISOString();
    id = await remembered.add({ ...describeVisitor(request, context), city, agreedAt });
  }
  return cookie(COOKIE, id, COOKIE_DAYS * 24 * 60 * 60);
}

/** A cookie that takes the place of someone's, and is gone at once. */
export const noCookie = () => cookie(COOKIE, "", 0);

/** Links an address to the history of whoever sent it, if they said I can remember them. */
export async function linkAddress(
  request: Request,
  site: Site,
  email: string | undefined,
  from: string,
) {
  if (!email || saysNo(request)) return;
  const id = await findReader(request, site);
  if (id) await openRemembered(site).link(id, email, from);
}

/** Saves an address for when I start emailing new posts. Nothing is sent yet. */
export async function subscribe(input: Record<string, unknown>, context: Context) {
  if (isBot(input)) return { ok: true };
  const email = checkOptionalEmail(input.email);
  if (!email) throw new Rejected(400, "Please add your email address.");
  const page = /^\/[\w./-]{0,99}$/.test(String(input.page)) ? String(input.page) : undefined;

  const remembered = openRemembered(context);
  await claim(remembered, "subscribers", SUBSCRIBERS_PER_DAY, context);
  await remembered.addSubscriber({ email, page, createdAt: new Date().toISOString() });
  // The same answer for an address that was there already, so nobody can test who's on the list.
  return { ok: true };
}

/** Deletes someone's history, and every address they gave me. What they wrote in public stays. */
export async function forgetEverything(id: string, context: Context) {
  const remembered = openRemembered(context);
  const history = await remembered.history(id);
  if (!history) return false;
  const emails = new Set(history.emails.map(({ email }) => email.toLowerCase()));
  for (const store of [openStore(context), openReplies(context)]) {
    const theirs = (await store.listAddresses()).filter(({ email }) =>
      emails.has(email?.toLowerCase()),
    );
    await Promise.all(theirs.map((address) => store.forgetAddress(address.id)));
  }
  for (const email of emails) {
    await remembered.forgetSubscribed(email);
    await remembered.unlink(email);
  }
  await remembered.forget(id);
  return true;
}
