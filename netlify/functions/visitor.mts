/**
 * Lets visitors sign in with Google, if they'd like to. lib/visitors/google.ts explains it.
 *
 *   GET    /api/visitor                who's signed in, if anyone, and the ids of what they wrote
 *   DELETE /api/visitor                sign out
 *   GET    /api/visitor/picture        their Google picture
 *   GET    /api/visitor/google         go to Google. ?next= is the page to come back to
 *   GET    /api/visitor/google/done    where Google sends people back
 */
import type { Config, Context } from "@netlify/functions";
import { isSameOrigin } from "../lib/accounts/auth.ts";
import { fail, reply, withCookies } from "../lib/http/reply.ts";
import { linkAtSignIn } from "../lib/stats/remembered.ts";
import {
  fetchPicture,
  forgetVisitor,
  leaveForGoogle,
  pictureAddress,
  renew,
  returnFromGoogle,
  whichVisitor,
} from "../lib/visitors/google.ts";
import { openGuestbook } from "../lib/visitors/guestbook.ts";
import { openReplies } from "../lib/visitors/replies.ts";

export const config: Config = {
  path: ["/api/visitor", "/api/visitor/picture", "/api/visitor/google", "/api/visitor/google/done"],
};

export default async function visitor(request: Request, context: Context): Promise<Response> {
  const { pathname } = new URL(request.url);

  if (pathname === "/api/visitor" && request.method === "DELETE") {
    if (!isSameOrigin(request)) return fail(403, "Not allowed.");
    return withCookies(reply({ ok: true }), ...forgetVisitor());
  }
  if (request.method !== "GET") return fail(405, "Not allowed.");

  switch (pathname) {
    case "/api/visitor/google": {
      const trip = await leaveForGoogle(request, context);
      return trip ? goTo(trip.to, trip.cookie) : fail(404, "Signing in with Google is off.");
    }
    case "/api/visitor/google/done": {
      const { to, cookies, visitor } = await returnFromGoogle(request, context);
      if (visitor) cookies.push(...(await linkAtSignIn(request, context, visitor)));
      return goTo(to, ...cookies);
    }
    case "/api/visitor/picture": {
      const picture = await fetchPicture(await whichVisitor(request, context));
      return picture ?? fail(404, "There’s no picture.");
    }
    default: {
      const visitor = await whichVisitor(request, context);
      if (!visitor) return reply({ visitor: null, wrote: [] });
      const { account, name, email } = visitor;
      const picture = pictureAddress(visitor);
      const stores = [openGuestbook(context), openReplies(context)];
      const wrote = await Promise.all(stores.map((store) => store.listOwned(account)));
      const answer = reply({ visitor: { name, email, picture }, wrote: wrote.flat() });
      return withCookies(answer, ...(await renew(visitor, context)));
    }
  }
}

function goTo(address: string, ...cookies: string[]) {
  const headers = { Location: address, "Cache-Control": "no-store" };
  return withCookies(new Response(null, { status: 302, headers }), ...cookies);
}
