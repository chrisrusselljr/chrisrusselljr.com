/**
 * A reader's choice to be remembered. src/scripts/remember.ts asks, and never without a click.
 *
 *   POST   /api/reader    yes: sets the cookie. With { google: true }, they were told that it covers
 *                         the Google account they sign in with too (lib/visitors/google.ts)
 *   DELETE /api/reader    no: clears the cookie and deletes everything kept under it
 *   GET    /api/reader    a copy of everything kept under the cookie
 */
import type { Config, Context } from "@netlify/functions";
import { isSameOrigin, whoIs } from "../lib/accounts/auth.ts";
import { findReader, noCookie, openRemembered, remember, saysNo } from "../lib/stats/remembered.ts";
import { withAddress } from "../lib/http/address.ts";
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
    // A page left open from before the notice mentioned Google doesn't send this.
    const coversGoogle = body?.google === true;
    const account = coversGoogle ? await whoIsPosting(request, context) : null;
    try {
      const mine = await remember(request, withAddress(request, context), {
        coversGoogle,
        account,
      });
      return withCookies(reply({ ok: true }, 201), mine);
    } catch (error) {
      if (error instanceof Rejected) return fail(error.status, error.message);
      throw error;
    }
  }
  return fail(405, "Not allowed.");
}
