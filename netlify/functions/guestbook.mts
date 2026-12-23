/**
 * Reads the guestbook, and lets me, an admin or its writer delete one.
 *
 *   GET    /api/guestbook    the latest notes
 *   DELETE /api/guestbook    { id }    delete a note, once signed in
 */
import type { Config, Context } from "@netlify/functions";
import { cacheAs } from "../lib/http/cache.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { GUESTBOOK_TAG, openGuestbook } from "../lib/visitors/guestbook.ts";
import { removeWritten } from "../lib/visitors/removals.ts";

const NOTES_SHOWN = 100;

export const config: Config = { path: "/api/guestbook" };

export default async function guestbook(request: Request, context: Context): Promise<Response> {
  const store = openGuestbook(context);

  switch (request.method) {
    // The same for everyone, me included, so that it can be cached.
    case "GET": {
      const response = reply({ notes: await store.list(NOTES_SHOWN) });
      cacheAs(GUESTBOOK_TAG, response.headers);
      return response;
    }

    case "DELETE":
      return removeWritten(request, context, store, "guestbook note");

    default:
      return fail(405, "Not allowed.");
  }
}
