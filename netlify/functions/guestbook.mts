/**
 * Reads the guestbook, and lets me delete a note.
 *
 *   GET    /api/guestbook    the latest notes
 *   DELETE /api/guestbook    delete a note, with the owner's password
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { fail, reply } from "../lib/reply.ts";
import { openStore } from "../lib/store.ts";

const NOTES_SHOWN = 100;

export const config: Config = {
  path: "/api/guestbook",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default async function guestbook(request: Request, context: Context): Promise<Response> {
  const store = openStore(context);

  switch (request.method) {
    case "GET":
      return reply({ notes: await store.list(NOTES_SHOWN) });

    case "DELETE": {
      if (!isOwner(request)) return fail(401, "That password isn't right.");
      const body = await request.json().catch(() => null);
      if (typeof body?.id !== "string") return fail(400, "Which note?");
      await store.remove(body.id);
      return reply({ ok: true });
    }

    default:
      return fail(405, "Not allowed.");
  }
}

/** With no GUESTBOOK_KEY set, nobody is the owner and nothing can be deleted. */
function isOwner(request: Request) {
  const key = process.env.GUESTBOOK_KEY;
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!key || !given) return false;

  // Equal-length hashes let timingSafeEqual compare passwords of any length.
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(key), hash(given));
}
