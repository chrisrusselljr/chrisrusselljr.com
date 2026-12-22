/**
 * Adds a note to the guestbook. It shows on the site right away.
 *
 *   POST /api/guestbook/sign    { name, message }
 *
 * This is separate from reading notes so that it can have a much stricter rate limit.
 */
import type { Config, Context } from "@netlify/functions";
import { findProblem, tidy } from "../lib/moderation.ts";
import { fail, reply } from "../lib/reply.ts";
import { type Note, openStore } from "../lib/store.ts";

const LIMITS = { name: 60, message: 500, notesPerDay: 50 };

export const config: Config = {
  path: "/api/guestbook/sign",
  // Five tries every three minutes for each visitor. Netlify answers 429 after that.
  rateLimit: { windowLimit: 5, windowSize: 180, aggregateBy: ["ip", "domain"] },
};

export default async function sign(request: Request, context: Context): Promise<Response> {
  if (request.method !== "POST") return fail(405, "Not allowed.");

  // Browsers won't send JSON here from another site, so only this site's form can post.
  const isJson = request.headers.get("content-type")?.startsWith("application/json");
  const body = isJson && (await request.json().catch(() => null));
  if (!body) return fail(400, "Something was missing. Please try again.");

  const createdAt = new Date().toISOString();
  const note: Note = {
    name: tidy(body.name).replace(/\s+/g, " "),
    message: tidy(body.message),
    createdAt,
  };

  // "website" is hidden from people, so a value there means a bot filled in the
  // form. Answer as if it worked, so the bot has no reason to try again.
  if (body.website) return reply({ note }, 201);

  if (!note.name || !note.message) return fail(400, "Please add your name and a note.");
  if (note.name.length > LIMITS.name || note.message.length > LIMITS.message) {
    return fail(400, "That's a bit too long.");
  }

  const problem = findProblem(note.name) ?? findProblem(note.message);
  if (problem) return fail(422, problem);

  // A ceiling for everyone together, in case a flood comes from many addresses.
  const store = openStore(context);
  if ((await store.countOn(createdAt.slice(0, 10))) >= LIMITS.notesPerDay) {
    return fail(503, "The guestbook is full for today. Please come back tomorrow.");
  }

  await store.add(note);
  return reply({ note }, 201);
}
