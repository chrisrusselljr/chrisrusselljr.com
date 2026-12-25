/**
 * Readers who said I can remember them, and people who want new posts by email.
 *
 * Saying yes puts a random id in a cookie. Everything here hangs on that id, so without a yes there
 * is no cookie and nothing in this store. An address is linked to an id only if its owner sent it in a form.
 * A Google account is linked when someone with a yes signs in, or someone signed in says yes. Signing in
 * isn't a yes, so after a no, or no answer, nothing is kept here.
 *
 *   people/<id>                     someone who said yes, and what they came with
 *   visits/<id>/<day>_<view>        one page they opened, replaced as they get further
 *   linked/<id>/<hash of address>   an address they gave me, and where
 *   accounts/<id>                   the Google account they signed in with
 *   subscribers/<hash of address>   someone who asked for new posts by email
 *   daily/<day>/...                 what has been used of each daily limit (lib/storage/slots.ts)
 *
 * What each person opened is also saved in "summaries", until they're forgotten or the next night, so that
 * the growth of one page doesn't read every visit again.
 *
 * The privacy page promises all of this, so change them together.
 */
import { randomUUID } from "node:crypto";
import type { Context } from "@netlify/functions";
import { cookie, hashOf, readCookie, whoIs } from "../accounts/auth.ts";
import { DAY, dayOf } from "../days.ts";
import { openLimits } from "../storage/slots.ts";
import { type Listed, workOutOnce } from "../storage/saved-work.ts";
import { openStore, type Site } from "../storage/store.ts";
import type { Visitor as GoogleVisitor } from "../visitors/google.ts";
import { openGuestbook } from "../visitors/guestbook.ts";
import { openReplies } from "../visitors/replies.ts";
import { checkOptionalEmail, claim, isBot, Rejected } from "../visitors/submissions.ts";
import { describeVisitor, type Visitor } from "./device.ts";
import type { View } from "./stats.ts";

const COOKIE = "__Host-reader";
/** The notice asks again a little before this. See src/scripts/remember.ts. */
const COOKIE_DAYS = 180;
/** How long a visit is kept, and how long after the last one a person is. */
const KEPT_DAYS = 365;
const MAX_VIEWS = 1000;
const SHOWN = 200;

/** The pages each person opened, saved. Change the number when what's saved for a person changes. */
const OPENED_SAVED = "opened-1";

const YES_PER_DAY = { each: 10, all: 300 };
const SUBSCRIBERS_PER_DAY = { each: 5, all: 100 };

interface Person extends Visitor {
  city?: string;
  agreedAt: string;
  /** Their yes covers a Google account. The notice didn't always say so. */
  coversGoogle?: boolean;
}

export type Visit = Omit<View, "id" | "day"> & Visitor & { at: string; city?: string };

interface Linked {
  email: string;
  /** What they were doing when they gave it, like "a reply". */
  from: string;
  createdAt: string;
}

/** Someone's Google account. Its email is with the other addresses, so it's deleted with them too. */
interface Account {
  /** Google's number for it, which is how I know the same person in two browsers. */
  account: string;
  name: string;
  picture?: string;
  linkedAt: string;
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
  const store = openStore(site, "remembered");
  const summaries = openStore(site, "summaries");
  const get = <T>(key: string): Promise<T | null> => store.get(key, { type: "json" });

  async function list(prefix: string) {
    const { blobs } = await store.list({ prefix });
    return blobs;
  }
  const keysOf = async (prefix: string) => (await list(prefix)).map(({ key }) => key);
  async function readAll<T>(keys: string[]) {
    const entries = await Promise.all(keys.map((key) => get<T>(key)));
    return entries.filter((entry) => entry !== null);
  }

  /** Writes something about a person, and takes it back if they were forgotten in the meantime. */
  async function keepFor(person: string, key: string, entry: object, onlyIfNew = false) {
    await store.setJSON(key, entry, { onlyIfNew });
    if (!(await get<Person>(`people/${person}`))) await store.delete(key);
  }

  /** Addresses, the first one given first. */
  async function readLinks(keys: string[]) {
    const links = await readAll<Linked>(keys);
    return links.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** The Google account linked to each person, for those who have one. */
  const listAccounts = async () => readAccounts(await keysOf("accounts/"));

  async function readAccounts(keys: string[]) {
    const accounts = new Map<string, Account>();
    await Promise.all(
      keys.map(async (key) => {
        const account = await get<Account>(key);
        if (account) accounts.set(key.slice("accounts/".length), account);
      }),
    );
    return accounts;
  }

  /** Someone's id, and their ids in other browsers where they linked the same Google account. */
  async function browsersOf(id: string) {
    const accounts = await listAccounts();
    const mine = accounts.get(id)?.account;
    const others = [...accounts].filter(([other, { account }]) => other !== id && account === mine);
    return [id, ...others.map(([other]) => other)];
  }

  /** Deletes everything kept under one cookie. */
  async function forgetBrowser(id: string) {
    // The person goes first, so that a page still open can't add to them.
    await store.delete(`people/${id}`);
    const keys = [...(await keysOf(`visits/${id}/`)), ...(await keysOf(`linked/${id}/`))];
    await Promise.all([`accounts/${id}`, ...keys].map((key) => store.delete(key)));
    await summaries.delete(OPENED_SAVED);
  }

  /**
   * The days someone came, by their id. With a page, only the days they opened that one. What each
   * person opened is saved, because working it out reads every visit there is.
   */
  async function daysById(page?: string) {
    const byPerson = async () =>
      Map.groupBy<string, Listed>(await list("visits/"), ({ key }) => key.split("/")[1]);
    const dayOfVisit = (key: string) => key.split("/")[2].slice(0, 10);
    if (!page) {
      return [...(await byPerson())].map(
        ([id, visits]) => [id, visits.map(({ key }) => dayOfVisit(key))] as const,
      );
    }
    const opened = await workOutOnce(
      summaries,
      OPENED_SAVED,
      byPerson(),
      () => true,
      async (keys) => {
        const visits = await Promise.all(
          keys.map(async (key) => ({ day: dayOfVisit(key), path: (await get<Visit>(key))?.path })),
        );
        return visits.filter(({ path }) => path !== undefined);
      },
    );
    return [...opened].map(
      ([id, visits]) =>
        [id, visits.filter(({ path }) => path === page).map(({ day }) => day)] as const,
    );
  }

  async function historyOf(id: string) {
    const person = await get<Person>(`people/${id}`);
    if (!person) return null;
    const [visits, emails, account] = await Promise.all([
      keysOf(`visits/${id}/`).then((keys) => readAll<Visit>(keys)),
      keysOf(`linked/${id}/`).then(readLinks),
      get<Account>(`accounts/${id}`),
    ]);
    visits.sort((a, b) => b.at.localeCompare(a.at));
    return { ...person, account, emails, visits };
  }

  return {
    listAccounts,

    find: (id: string) => get<Person>(`people/${id}`),

    async add(person: Person) {
      const id = randomUUID();
      await store.setJSON(`people/${id}`, person);
      return id;
    },

    /** Notes that someone has now said yes to linking a Google account too. */
    async coverGoogle(id: string) {
      const person = await get<Person>(`people/${id}`);
      if (!person || person.coversGoogle) return;
      // Only if they're still there, so that this can't bring back someone being forgotten.
      const { etag } = (await store.getMetadata(`people/${id}`)) ?? {};
      if (!etag) return;
      const covered = { ...person, coversGoogle: true };
      await store.setJSON(`people/${id}`, covered, { onlyIfMatch: etag });
    },

    /** Whether they agreed to that, with the notice or, before it said so, with a box of its own. */
    async mayLinkGoogle(id: string) {
      const [person, linked] = await Promise.all([
        get<Person>(`people/${id}`),
        get<Account>(`accounts/${id}`),
      ]);
      return person !== null && (person.coversGoogle === true || linked !== null);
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

    /** Whether this browser's history belongs to someone with another Google account. */
    async isSomeoneElse(person: string, { account }: GoogleVisitor) {
      const linked = await get<Account>(`accounts/${person}`);
      return linked !== null && linked.account !== account;
    },

    /** Links the Google account someone is signed in with, or brings its name and picture up to date. */
    async linkAccount(person: string, { account, name, picture, email }: GoogleVisitor) {
      const linked: Account = { account, name, picture, linkedAt: new Date().toISOString() };
      await keepFor(person, `accounts/${person}`, linked);
      if (email) await this.link(person, email, "Google");
    },

    /** Everyone I can remember, most recent first. A Google account is one person in any browser. */
    async list() {
      const keys = await keysOf("");
      /** The keys of one kind, by whose they are. */
      const byPerson = (kind: string) =>
        Map.groupBy(
          keys.filter((key) => key.startsWith(`${kind}/`)),
          (key) => key.split("/")[1],
        );
      const [visits, links] = [byPerson("visits"), byPerson("linked")];
      const accounts = await readAccounts([...byPerson("accounts").values()].flat());
      const browsers = [...byPerson("people").keys()].map((id) => {
        const days = (visits.get(id) ?? []).map((visit) => visit.split("/")[2].slice(0, 10)).sort();
        return { id, days };
      });
      const latestFirst = (a: { days: string[] }, b: { days: string[] }) =>
        (b.days.at(-1) ?? "").localeCompare(a.days.at(-1) ?? "");
      const shown = [
        ...Map.groupBy(
          browsers.sort(latestFirst),
          ({ id }) => accounts.get(id)?.account ?? id,
        ).values(),
      ]
        .map((theirs) => ({
          ids: theirs.map(({ id }) => id),
          days: theirs.flatMap(({ days }) => days).sort(),
        }))
        .sort(latestFirst)
        .slice(0, SHOWN);
      const people = await Promise.all(
        shown.map(async ({ ids, days }) => {
          const [id] = ids;
          const [person, ...linked] = await Promise.all([
            get<Person>(`people/${id}`),
            ...ids.map((one) => readLinks(links.get(one) ?? [])),
          ]);
          if (!person) return null;
          const counts = { views: days.length, days: new Set(days).size, last: days.at(-1) };
          const emails = [...new Set(linked.flat().map(({ email }) => email))];
          const { name, picture } = accounts.get(id) ?? {};
          return { id, ...person, ...counts, emails, name, picture };
        }),
      );
      return people.filter((person) => person !== null);
    },

    /**
     * The days each person came, and nothing about who they are, to see how many come back.
     * With a page, only the days they opened that one.
     */
    async listDays(page?: string) {
      const [visits, accounts] = await Promise.all([daysById(page), listAccounts()]);
      const days = new Map<string, Set<string>>();
      for (const [id, theirs] of visits) {
        if (!theirs.length) continue;
        const person = accounts.get(id)?.account ?? id;
        days.set(person, new Set([...(days.get(person) ?? []), ...theirs]));
      }
      return [...days.values()].map((theirs) => [...theirs].sort());
    },

    /** Everything kept under one cookie, or null if there's nobody with that id. */
    historyOf,

    /**
     * The same from every browser where they linked their account. It's only for me: someone else
     * might use one of those browsers, so none of them can show what was read in another.
     */
    async fullHistory(id: string) {
      const [mine, ...others] = await Promise.all((await browsersOf(id)).map(historyOf));
      if (!mine) return null;
      const all = [mine, ...others.filter((other) => other !== null)];
      const emails = Map.groupBy(
        all.flatMap((one) => one.emails),
        ({ email }) => email.toLowerCase(),
      );
      return {
        ...mine,
        emails: [...emails.values()].map(([first]) => first),
        visits: all.flatMap((one) => one.visits).sort((a, b) => b.at.localeCompare(a.at)),
      };
    },

    /** Deletes someone's history, in every browser where they linked the same Google account. */
    async forget(id: string) {
      await Promise.all((await browsersOf(id)).map(forgetBrowser));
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
        if (person && person.agreedAt.slice(0, 10) < oldest) await forgetBrowser(id);
      }
      // People are listed last, so that someone who says yes right now isn't taken for a leftover.
      const kinds = ["visits/", "linked/", "accounts/"];
      const theirs = (await Promise.all(kinds.map(keysOf))).flat();
      const people = new Set((await keysOf("people/")).map((key) => key.split("/")[1]));
      const orphans = theirs.filter((key) => !people.has(key.split("/")[1]));
      await Promise.all(orphans.map((key) => store.delete(key)));
      await summaries.delete(OPENED_SAVED); // so that nobody deleted here is still in it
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

/**
 * Remembers someone who said yes, and returns their cookie. Saying yes again keeps their history.
 * With `coversGoogle`, the yes was also to linking a Google account, now or when they sign in.
 */
export async function remember(
  request: Request,
  context: Context,
  { coversGoogle = false, account = null as GoogleVisitor | null } = {},
) {
  const remembered = openRemembered(context);
  let id = await findReader(request, context);
  // Two people can share a browser. The second one starts their own history.
  if (id && account && (await remembered.isSomeoneElse(id, account))) id = null;
  if (!id) {
    await claim(remembered, "yes", YES_PER_DAY, context);
    const city = context.geo?.city;
    const agreedAt = new Date().toISOString();
    const visitor = describeVisitor(request, context);
    id = await remembered.add({ ...visitor, city, agreedAt, coversGoogle });
  } else if (coversGoogle) {
    await remembered.coverGoogle(id);
  }
  if (coversGoogle && account) await remembered.linkAccount(id, account);
  return cookie(COOKIE, id, COOKIE_DAYS * 24 * 60 * 60);
}

/** A cookie that takes the place of someone's, and is gone at once. */
export const noCookie = () => cookie(COOKIE, "", 0);

/**
 * Links the account someone just signed in with, if they said yes to that. Returns any cookies to set.
 * If the history in this browser is someone else's, it lets go of it, and the notice asks again.
 */
export async function linkAtSignIn(request: Request, context: Context, account: GoogleVisitor) {
  try {
    const id = await findReader(request, context);
    if (!id) return [];
    const remembered = openRemembered(context);
    if (await remembered.isSomeoneElse(id, account)) return [noCookie()];
    if (saysNo(request) || (await whoIs(request, context))) return [];
    if (await remembered.mayLinkGoogle(id)) await remembered.linkAccount(id, account);
  } catch (error) {
    // They're signed in all the same.
    console.error("Couldn't link a Google account:", (error as Error).message);
  }
  return [];
}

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

/** The notes and replies someone wrote while signed in to a Google account, newest first. */
export async function listWritten(account: string, context: Context) {
  const [notes, replies] = [openGuestbook(context), openReplies(context)];
  const [noteIds, replyIds] = await Promise.all([
    notes.listOwned(account),
    replies.listOwned(account),
  ]);
  const written = await Promise.all([
    ...noteIds.map(async (id) => ({ page: "/guestbook/", entry: await notes.find(id) })),
    ...replyIds.map(async (id) => ({
      page: `/blog/${id.split("/")[0]}/`,
      entry: await replies.find(id),
    })),
  ]);
  return written
    .flatMap(({ page, entry }) =>
      entry ? [{ page, message: entry.message, createdAt: entry.createdAt }] : [],
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Deletes someone's history, and every address they gave me. What they wrote in public stays. */
export async function forgetEverything(id: string, context: Context) {
  const remembered = openRemembered(context);
  const history = await remembered.fullHistory(id);
  if (!history) return false;
  const emails = new Set(history.emails.map(({ email }) => email.toLowerCase()));
  for (const store of [openGuestbook(context), openReplies(context)]) {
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
