/** The rules for what visitors can send: guestbook notes and private messages. */
import type { Context } from "@netlify/functions";
import { emailMe } from "../email.ts";
import { type Limits, secondsLeftToday } from "../storage/slots.ts";
import { isPosingAsMe, type Visitor } from "./google.ts";
import { type Note, openGuestbook } from "./guestbook.ts";
import { findProblem, tidy, tidyLine } from "./moderation.ts";

type Input = Record<string, unknown>;

const NOTE = { name: 60, message: 500, perDay: { each: 5, all: 50 } };
const MESSAGE = { name: 60, email: 200, message: 3000, perDay: { each: 5, all: 30 } };

/** Well under the daily limit for all messages, so agents can't use up the form for people. */
const AGENT_MESSAGES_PER_DAY = 10;

/**
 * How many are allowed in a day. `all` covers everyone together, in case a flood comes from many
 * addresses. `each` is for one address, so that nobody can use it all up for everyone else.
 */
interface PerDay {
  each: number;
  all: number;
}

export const NOT_MY_NAME = "That's my name. Please use yours.";

/** Something was wrong with what was sent. The message is safe to show the sender. */
export class Rejected extends Error {
  readonly status: number;
  /** Seconds until it's worth trying again. Every limit that ends in one of these is for a day. */
  readonly retryAfter?: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    if (status === 429 || status === 503) this.retryAfter = secondsLeftToday();
  }
}

/** An agent can't tell when tomorrow is here, so it's told that too. */
export function explainToAgent({ message, retryAfter }: Rejected) {
  if (!retryAfter) return message;
  const hours = Math.ceil(retryAfter / 3600);
  return `${message} The limits start over at 00:00 UTC, in ${hours === 1 ? "less than an hour" : `about ${hours} hours`}.`;
}

/** Takes a place in today's limit, for this visitor and for everyone, or says why there isn't one. */
export async function claim(
  limits: Limits,
  name: string,
  { each, all }: PerDay,
  { ip }: Pick<Context, "ip">,
) {
  const own = await limits.takeSlot(`${name}-from/${await limits.nameAddress(ip)}`, each);
  if (!own) throw new Rejected(429, "That's all you can send today. Please come back tomorrow.");
  const shared = await limits.takeSlot(name, all);
  if (!shared) {
    await own.giveBack();
    throw new Rejected(503, "The site has had a lot of these today. Please come back tomorrow.");
  }
  return {
    number: shared.number,
    giveBack: () => Promise.all([own.giveBack(), shared.giveBack()]),
  };
}

/**
 * Adds a note to the guestbook and emails me about it. A visitor who signed in with Google goes by
 * the name and email Google gave, whatever else was sent.
 */
export async function leaveNote(
  input: Input,
  context: Context,
  verifiedAs?: string,
  visitor?: Visitor,
) {
  const createdAt = new Date().toISOString();
  const note: Note = {
    name: visitor?.name ?? tidyLine(input.name),
    message: tidy(input.message),
    createdAt,
    verifiedAs,
    signedIn: visitor && true,
  };
  if (isBot(input)) return { note };

  if (!note.name || !note.message) throw new Rejected(400, "Please add your name and a note.");
  checkLength(note.name, NOTE.name);
  checkLength(note.message, NOTE.message);
  const problem = findProblem(note.name) ?? findProblem(note.message);
  if (problem) throw new Rejected(422, problem);
  if (visitor && isPosingAsMe(visitor)) throw new Rejected(422, NOT_MY_NAME);
  const email = visitor ? visitor.email : checkOptionalEmail(input.email);

  const store = openGuestbook(context);
  await claim(store, "notes", NOTE.perDay, context);
  const added = await store.add(note);
  if (visitor) await keepQuietly(() => store.keepOwner(added.id, visitor.account));
  if (email) await keepQuietly(() => store.keepAddress(added.id, email));

  // The note is already up, so a failed email shouldn't look like a failed note.
  await emailMe(
    {
      subject: `Guestbook note from ${note.name}`,
      text: `${note.message}\n\n${note.name}`,
      replyTo: email,
    },
    context,
  ).catch((error) => console.error("Couldn't email about a note:", error.message));

  return { note: added };
}

/**
 * Emails me a private message. It isn't kept anywhere on the site.
 * `via` tells me how it was sent, when that wasn't the form on the site.
 */
export async function sendMessage(input: Input, context: Context, via?: string) {
  const name = tidyLine(input.name);
  const email = tidyLine(input.email);
  const message = tidy(input.message);
  if (isBot(input)) return { ok: true };

  if (!name || !message) throw new Rejected(400, "Please add your name and a message.");
  checkEmail(email);
  checkLength(name, MESSAGE.name);
  checkLength(message, MESSAGE.message);

  const store = openGuestbook(context);
  const slot = await claim(store, "messages", MESSAGE.perDay, context);

  try {
    const text = [message, `${name}\n${email}`, via && `Sent by ${via}.`]
      .filter(Boolean)
      .join("\n\n");
    await emailMe({ subject: `Message from ${name}`, text, replyTo: email }, context);
  } catch (error) {
    await slot.giveBack(); // Nothing was sent, so it doesn't count.
    console.error("Couldn't email a message:", (error as Error).message);
    throw new Rejected(502, "Your message didn't send. Please email me instead.");
  }
  return { ok: true };
}

/** Emails me a message from an AI agent, labeled as one, within the agents' own daily limit. */
export async function sendAgentMessage(input: Input, context: Context, verifiedAs?: string) {
  if (isBot(input)) return { ok: true }; // before it can use up a place meant for real messages
  const slot = await openGuestbook(context).takeSlot(
    "messages-from-agents",
    AGENT_MESSAGES_PER_DAY,
  );
  if (!slot) {
    throw new Rejected(503, "Agents have sent a lot of messages today. Please email me instead.");
  }
  try {
    return await sendMessage(input, context, nameSender(verifiedAs));
  } catch (error) {
    await slot.giveBack(); // Nothing was sent, so it doesn't count.
    throw error;
  }
}

/**
 * "website" is hidden from people, so a value there means a bot filled in the form.
 * Bots get the usual answer, so they have no reason to try again.
 */
export function isBot(input: Input) {
  return Boolean(input.website);
}

/** How I'm told that an AI agent sent something. */
export const nameSender = (verifiedAs?: string) =>
  verifiedAs ? `an AI agent, verified as ${verifiedAs}` : "an AI agent";

function checkEmail(email: string) {
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
    throw new Rejected(400, "Please check your email address, so I can write back.");
  }
  checkLength(email, MESSAGE.email);
}

/** The address someone chose to leave, or undefined if they didn't. */
export function checkOptionalEmail(value: unknown) {
  const email = tidyLine(value);
  if (!email) return;
  checkEmail(email);
  return email;
}

/** What they wrote is already up, so failing to keep who they are shouldn't look like it isn't. */
export async function keepQuietly(keep: () => Promise<void>) {
  try {
    await keep();
  } catch (error) {
    console.error("Couldn't keep who wrote something:", (error as Error).message);
  }
}

export function checkLength(text: string, limit: number) {
  if (text.length > limit) throw new Rejected(400, "That's a bit too long.");
}
