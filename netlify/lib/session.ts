/** Signs me in to the studio, and out again. */
import type { Context } from "@netlify/functions";
import { endedCookie, isPassword, isSameOrigin, ownerKey, sessionCookie } from "./auth.ts";
import { readJson } from "./body.ts";
import { fail, reply } from "./reply.ts";

export async function session(request: Request, context: Context): Promise<Response> {
  if (!isSameOrigin(request)) return fail(403, "Not allowed.");

  switch (request.method) {
    case "POST": {
      if (!ownerKey()) return fail(503, "Set GUESTBOOK_KEY to at least 12 characters first.");
      const body = await readJson(request, 1000);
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
