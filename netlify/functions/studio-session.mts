/**
 * Signs me in to the studio, and out again.
 *
 *   POST   /api/studio/session    { password }
 *   DELETE /api/studio/session
 */
import type { Config, Context } from "@netlify/functions";
import { endedCookie, isPassword, isSameOrigin, sessionCookie, ownerKey } from "../lib/auth.ts";
import { fail, reply } from "../lib/reply.ts";

export const config: Config = {
  path: "/api/studio/session",
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default async function session(request: Request, context: Context): Promise<Response> {
  if (!isSameOrigin(request)) return fail(403, "Not allowed.");

  switch (request.method) {
    case "POST": {
      if (!ownerKey()) return fail(503, "Set GUESTBOOK_KEY to at least 12 characters first.");
      const body = await request.json().catch(() => null);
      if (!isPassword(body?.password)) return fail(401, "That password isn't right.");
      return withCookie(sessionCookie(context));
    }

    case "DELETE":
      return withCookie(endedCookie());

    default:
      return fail(405, "Not allowed.");
  }
}

function withCookie(cookie: string) {
  const response = reply({ ok: true });
  response.headers.set("Set-Cookie", cookie);
  return response;
}
