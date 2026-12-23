/**
 * Reads the guestbook, and lets me or an admin delete a note.
 *
 *   GET    /api/guestbook    the latest notes
 *   DELETE /api/guestbook    { id }    delete a note, once signed in
 */
import type { Config, Context } from "@netlify/functions";
import { OWNER } from "../../src/config.ts";
import { rightsOf } from "../lib/accounts.ts";
import { record } from "../lib/activity.ts";
import { isSameOrigin, whoIs } from "../lib/auth.ts";
import { readJson } from "../lib/body.ts";
import { cacheAs } from "../lib/cache.ts";
import { fail, reply } from "../lib/reply.ts";
import { GUESTBOOK_TAG, openStore } from "../lib/store.ts";

const NOTES_SHOWN = 100;

export const config: Config = { path: "/api/guestbook" };

export default async function guestbook(request: Request, context: Context): Promise<Response> {
  const store = openStore(context);

  switch (request.method) {
    // The same for everyone, me included, so that it can be cached.
    case "GET": {
      const response = reply({ notes: await store.list(NOTES_SHOWN) });
      cacheAs(GUESTBOOK_TAG, response.headers);
      return response;
    }

    case "DELETE": {
      const me = await whoIs(request, context);
      if (!me) return fail(401, "Please sign in first.");
      if (!rightsOf(me.person).includes("moderate")) return fail(403, `Ask ${OWNER} to do that.`);
      if (!isSameOrigin(request)) return fail(403, "Not allowed.");
      const body = await readJson(request, 1000);
      if (typeof body?.id !== "string") return fail(400, "Which note?");
      await store.remove(body.id);
      await record(context, { who: me.person.name, did: "deleted a guestbook note" });
      return reply({ ok: true });
    }

    default:
      return fail(405, "Not allowed.");
  }
}
