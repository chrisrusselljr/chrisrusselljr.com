/**
 * The email addresses people gave me. Only for me.
 *
 *   GET    /api/studio/contacts    everyone who gave one, newest first
 *   DELETE /api/studio/contacts    { source, id }    forget the address, and keep what they wrote
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import type { Me } from "../lib/accounts/auth.ts";
import { mustBeOwner, signedInOnly } from "../lib/accounts/studio.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { openRemembered } from "../lib/stats/remembered.ts";
import { openGuestbook } from "../lib/visitors/guestbook.ts";
import { openReplies } from "../lib/visitors/replies.ts";

export const config: Config = { path: "/api/studio/contacts" };

const Target = z.object({
  /** "readers" is an address that's only in someone's history, from a message or from Google. */
  source: z.enum(["guestbook", "replies", "subscribers", "readers"]),
  id: z.string().min(1),
});

export interface Contact {
  source: "guestbook" | "replies" | "subscribers" | "readers";
  id: string;
  email: string;
  name?: string;
  message?: string;
  createdAt?: string;
  /** The post they replied to. */
  post?: string;
  /** Their Google picture, if they linked that account to their history. */
  picture?: string;
  /** Their history, if they said I can remember them. */
  reader?: string;
}

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  mustBeOwner(me); // they were only promised to me
  if (request.method === "GET") return reply({ contacts: await listContacts(context) });
  if (request.method === "DELETE") {
    const { source, id } = Target.parse(await request.json());
    await forgetContact(source, id, context);
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});

async function listContacts(context: Context): Promise<Contact[]> {
  const remembered = openRemembered(context);
  const [notes, replies, subscribers, links, accounts] = await Promise.all([
    listWriters("guestbook", context),
    listWriters("replies", context),
    remembered.listSubscribers(),
    remembered.listLinks(),
    remembered.listAccounts(),
  ]);
  const known: Contact[] = [
    ...notes,
    ...replies,
    ...subscribers.map(({ id, email = "", createdAt }) => ({
      source: "subscribers" as const,
      id,
      email,
      createdAt,
    })),
  ];
  const readers = new Map(links.map(({ email = "", person }) => [email.toLowerCase(), person]));
  const addresses = new Set(known.map(({ email }) => email.toLowerCase()));
  // Someone who linked the same address in two browsers is still one person.
  const once = new Map(links.map((link) => [link.email?.toLowerCase(), link])).values();
  const privately = [...once]
    .filter(({ email = "" }) => !addresses.has(email.toLowerCase()))
    .map(({ id, email = "", createdAt }) => ({ source: "readers" as const, id, email, createdAt }));
  const time = ({ createdAt = "" }: Contact) => createdAt;
  return [...known, ...privately]
    .map((contact: Contact) => {
      const reader = readers.get(contact.email.toLowerCase());
      const { name, picture } = accounts.get(reader ?? "") ?? {};
      return { ...contact, name: contact.name ?? name, picture, reader };
    })
    .sort((a, b) => time(b).localeCompare(time(a)));
}

const storeOf = (source: "guestbook" | "replies", context: Context) =>
  source === "guestbook" ? openGuestbook(context) : openReplies(context);

/** Everyone who left an address with a note or a reply. */
async function listWriters(source: "guestbook" | "replies", context: Context): Promise<Contact[]> {
  const store = storeOf(source, context);
  return Promise.all(
    (await store.listAddresses()).map(async ({ id, email }) => {
      const { name, message, createdAt } = (await store.find(id)) ?? {};
      const post = source === "replies" ? id.split("/")[0] : undefined;
      return { source, id, email, name, message, createdAt, post };
    }),
  );
}

/** Forgets an address in one place, and takes it off its owner's history too. */
async function forgetContact(source: Contact["source"], id: string, context: Context) {
  const contact = (await listContacts(context)).find(
    (other) => other.source === source && other.id === id,
  );
  const remembered = openRemembered(context);
  if (source === "subscribers") await remembered.forgetSubscriber(id);
  else if (source !== "readers") await storeOf(source, context).forgetAddress(id);
  if (contact) await remembered.unlink(contact.email);
}
