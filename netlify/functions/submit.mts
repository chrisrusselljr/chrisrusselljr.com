/**
 * Everything a stranger can send, apart from what AI agents use.
 *
 *   POST   /api/guestbook/sign    { name, message }           shows on the site right away
 *   POST   /api/message           { name, email, message }    comes to my inbox only
 *   POST   /api/studio/session    { password }                signs me in
 *   DELETE /api/studio/session                                signs me out
 *
 * One function handles them all so that they share one strict limit. Netlify allows two
 * per project, and the other one, in netlify.toml, covers the whole site.
 */
import type { Config, Context } from "@netlify/functions";
import { readJson } from "../lib/body.ts";
import { fail, reply } from "../lib/reply.ts";
import { session } from "../lib/session.ts";
import { leaveNote, Rejected, sendMessage } from "../lib/submissions.ts";

export const config: Config = {
  path: ["/api/guestbook/sign", "/api/message", "/api/studio/session"],
  // Ten tries every three minutes for each visitor. Netlify answers 429 after that.
  rateLimit: { windowLimit: 10, windowSize: 180, aggregateBy: ["ip", "domain"] },
};

const MAX_LENGTH = 20_000;

export default async function submit(request: Request, context: Context): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/studio/session") return session(request, context);
  if (request.method !== "POST") return fail(405, "Not allowed.");

  // Browsers won't send JSON here from another site, so only this site's forms can post.
  const isJson = request.headers.get("content-type")?.startsWith("application/json");
  const body = isJson && (await readJson(request, MAX_LENGTH));
  if (!body) return fail(400, "Something was missing. Please try again.");

  try {
    return reply(await (pathname === "/api/message" ? sendMessage : leaveNote)(body, context), 201);
  } catch (error) {
    if (error instanceof Rejected) return fail(error.status, error.message);
    throw error;
  }
}
