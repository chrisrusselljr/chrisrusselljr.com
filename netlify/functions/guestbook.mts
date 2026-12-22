/**
 * Reads the guestbook, and lets me delete a note.
 *
 *   GET    /api/guestbook    the latest notes, and whether the reader is me
 *   DELETE /api/guestbook    delete a note, once I'm signed in
 */
import type { Config, Context } from "@netlify/functions";
import { isSameOrigin, isSignedIn } from "../lib/auth.ts";
import { fail, reply } from "../lib/reply.ts";
import { openStore } from "../lib/store.ts";

const NOTES_SHOWN = 100;

export const config: Config = {
  path: "/api/guestbook",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default async function guestbook(request: Request, context: Context): Promise<Response> {
  const store = openStore(context);
  const isOwner = isSignedIn(request, context);

  switch (request.method) {
    case "GET":
      return reply({ notes: await store.list(NOTES_SHOWN), isOwner });

    case "DELETE": {
      if (!isOwner) return fail(401, "Please sign in first.");
      if (!isSameOrigin(request)) return fail(403, "Not allowed.");
      const body = await request.json().catch(() => null);
      if (typeof body?.id !== "string") return fail(400, "Which note?");
      await store.remove(body.id);
      return reply({ ok: true });
    }

    default:
      return fail(405, "Not allowed.");
  }
}
