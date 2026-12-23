/**
 * A reader's choice to be remembered. src/lib/remember.ts asks, and never without a click.
 *
 *   POST   /api/reader    yes: sets the cookie
 *   DELETE /api/reader    no: clears the cookie and deletes everything kept under it
 *   GET    /api/reader    a copy of everything kept under the cookie
 */
import type { Config, Context } from "@netlify/functions";
import { isSameOrigin, whoIs } from "../lib/auth.ts";
import { findReader, noCookie, openRemembered, remember, saysNo } from "../lib/remembered.ts";
import { fail, reply, withCookies } from "../lib/reply.ts";
import { Rejected } from "../lib/submissions.ts";

export const config: Config = { path: "/api/reader" };

export default async function reader(request: Request, context: Context): Promise<Response> {
  if (request.method === "GET") {
    const id = await findReader(request, context);
    return reply({ kept: id && (await openRemembered(context).history(id)) });
  }
  if (!isSameOrigin(request)) return fail(403, "Not allowed.");

  if (request.method === "DELETE") {
    const id = await findReader(request, context);
    if (id) await openRemembered(context).forget(id);
    return withCookies(reply({ ok: true }), noCookie());
  }
  if (request.method === "POST") {
    if (saysNo(request) || (await whoIs(request, context))) return fail(409, "Not remembered.");
    try {
      return withCookies(reply({ ok: true }, 201), await remember(request, context));
    } catch (error) {
      if (error instanceof Rejected) return fail(error.status, error.message);
      throw error;
    }
  }
  return fail(405, "Not allowed.");
}
