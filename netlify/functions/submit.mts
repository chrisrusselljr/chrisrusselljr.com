/**
 * Everything a visitor can send me.
 *
 *   POST /api/guestbook/sign    { name, message }           shows on the site right away
 *   POST /api/message           { name, email, message }    comes to my inbox only
 *
 * One function handles both so that they share one strict rate limit.
 */
import type { Config, Context } from "@netlify/functions";
import { fail, reply } from "../lib/reply.ts";
import { leaveNote, Rejected, sendMessage } from "../lib/submissions.ts";

export const config: Config = {
  path: ["/api/guestbook/sign", "/api/message"],
  // Five tries every three minutes for each visitor. Netlify answers 429 after that.
  rateLimit: { windowLimit: 5, windowSize: 180, aggregateBy: ["ip", "domain"] },
};

export default async function submit(request: Request, context: Context): Promise<Response> {
  if (request.method !== "POST") return fail(405, "Not allowed.");

  // Browsers won't send JSON here from another site, so only this site's forms can post.
  const isJson = request.headers.get("content-type")?.startsWith("application/json");
  const body = isJson && (await request.json().catch(() => null));
  if (!body) return fail(400, "Something was missing. Please try again.");

  try {
    const isMessage = new URL(request.url).pathname === "/api/message";
    return reply(await (isMessage ? sendMessage : leaveNote)(body, context), 201);
  } catch (error) {
    if (error instanceof Rejected) return fail(error.status, error.message);
    throw error;
  }
}
