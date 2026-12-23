/**
 * A reader's choice to be remembered. src/lib/remember.ts asks, and never without a click.
 *
 *   POST   /api/reader    yes: sets the cookie. With { account: true }, it's also a yes to linking the
 *                         Google account they're signed in with (lib/visitors/google.ts)
 *   DELETE /api/reader    no: clears the cookie and deletes everything kept under it
 *   GET    /api/reader    a copy of everything kept under the cookie
 */
import type { Config, Context } from "@netlify/functions";
import { isSameOrigin, whoIs } from "../lib/accounts/auth.ts";
import { findReader, noCookie, openRemembered, remember, saysNo } from "../lib/stats/remembered.ts";
import { fail, reply, withCookies } from "../lib/http/reply.ts";
import { Rejected } from "../lib/visitors/submissions.ts";
import { whoIsPosting } from "../lib/visitors/google.ts";

export const config: Config = { path: "/api/reader" };

export default async function reader(request: Request, context: Context): Promise<Response> {
  if (request.method === "GET") {
    const id = await findReader(request, context);
    return reply({ kept: id && (await openRemembered(context).historyOf(id)) });
  }
  if (!isSameOrigin(request)) return fail(403, "Not allowed.");

  if (request.method === "DELETE") {
    const id = await findReader(request, context);
    if (id) await openRemembered(context).forget(id);
    return withCookies(reply({ ok: true }), noCookie());
  }
  if (request.method === "POST") {
    if (saysNo(request) || (await whoIs(request, context))) return fail(409, "Not remembered.");
    const body = await request.json().catch(() => null);
    const account = body?.account === true ? await whoIsPosting(request, context) : undefined;
    if (account === null) return fail(401, "You aren’t signed in with Google.");
    try {
      return withCookies(reply({ ok: true }, 201), await remember(request, context, account));
    } catch (error) {
      if (error instanceof Rejected) return fail(error.status, error.message);
      throw error;
    }
  }
  return fail(405, "Not allowed.");
}
