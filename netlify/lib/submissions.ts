/** The rules for what visitors can send: guestbook notes and private messages. */
import type { Context } from "@netlify/functions";
import { emailMe } from "./email.ts";
import { findProblem, tidy } from "./moderation.ts";
import { type Note, openStore } from "./store.ts";

type Input = Record<string, unknown>;

// The daily limits cover everyone together, in case a flood comes from many addresses.
const NOTE = { name: 60, message: 500, perDay: 50 };
const MESSAGE = { name: 60, email: 200, message: 3000, perDay: 30 };

/** Something was wrong with what was sent. The message is safe to show the sender. */
export class Rejected extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Adds a note to the guestbook and emails me about it. */
export async function leaveNote(input: Input, context: Context) {
  const createdAt = new Date().toISOString();
  const note: Note = { name: tidyLine(input.name), message: tidy(input.message), createdAt };
  if (isBot(input)) return { note };

  if (!note.name || !note.message) throw new Rejected(400, "Please add your name and a note.");
  checkLength(note.name, NOTE.name);
  checkLength(note.message, NOTE.message);
  const problem = findProblem(note.name) ?? findProblem(note.message);
  if (problem) throw new Rejected(422, problem);

  const store = openStore(context);
  if ((await store.countOn(createdAt.slice(0, 10))) >= NOTE.perDay) {
    throw new Rejected(503, "The guestbook is full for today. Please come back tomorrow.");
  }
  await store.add(note);

  // The note is already up, so a failed email shouldn't look like a failed note.
  await emailMe(
    { subject: `Guestbook note from ${note.name}`, text: `${note.message}\n\n${note.name}` },
    context,
  ).catch((error) => console.error("Couldn't email about a note:", error.message));

  return { note };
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
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
    throw new Rejected(400, "Please check your email address, so I can write back.");
  }
  checkLength(name, MESSAGE.name);
  checkLength(email, MESSAGE.email);
  checkLength(message, MESSAGE.message);

  const store = openStore(context);
  const now = new Date().toISOString();
  if ((await store.countMessagesOn(now.slice(0, 10))) >= MESSAGE.perDay) {
    throw new Rejected(503, "I've had a lot of messages today. Please email me instead.");
  }

  try {
    const text = [message, `${name}\n${email}`, via && `Sent by ${via}.`]
      .filter(Boolean)
      .join("\n\n");
    await emailMe({ subject: `Message from ${name}`, text, replyTo: email }, context);
  } catch (error) {
    console.error("Couldn't email a message:", (error as Error).message);
    throw new Rejected(502, "Your message didn't send. Please email me instead.");
  }
  await store.countMessage(now);
  return { ok: true };
}

/**
 * "website" is hidden from people, so a value there means a bot filled in the form.
 * Bots get the usual answer, so they have no reason to try again.
 */
export function isBot(input: Input) {
  return Boolean(input.website);
}

export function tidyLine(value: unknown) {
  return tidy(value).replace(/\s+/g, " ");
}

export function checkLength(text: string, limit: number) {
  if (text.length > limit) throw new Rejected(400, "That's a bit too long.");
}
