/**
 * Everything a visitor can send me.
 *
 *   POST /api/guestbook/sign    { name, message }           shows on the site right away
 *   POST /api/message           { name, email, message }    comes to my inbox only
 *   POST /api/reply             { post, name, message }     shows under the post right away
 *   POST /api/agents/token      { name }                    gives an AI agent its own token
 *   POST /api/agents/reply      { post, message }           an agent's reply, sent with its token
 *
 * One function handles them all so that they share one strict rate limit.
 */
import type { Config, Context } from "@netlify/functions";
import { bearer, isSameOrigin, isSignedIn } from "../lib/auth.ts";
import { giveToken, replyAsAgent, replyAsAuthor, replyAsPerson } from "../lib/replies.ts";
import { fail, reply } from "../lib/reply.ts";
import { recordAgentAction } from "../lib/stats.ts";
import { leaveNote, Rejected, sendMessage } from "../lib/submissions.ts";

/** Far more than any form can hold. */
const MAX_BODY = 20_000;

export const config: Config = {
  path: [
    "/api/guestbook/sign",
    "/api/message",
    "/api/reply",
    "/api/agents/token",
    "/api/agents/reply",
  ],
  // Five tries every three minutes for each visitor. Netlify answers 429 after that.
  rateLimit: { windowLimit: 5, windowSize: 180, aggregateBy: ["ip", "domain"] },
};

export default async function submit(request: Request, context: Context): Promise<Response> {
  if (request.method !== "POST") return fail(405, "Not allowed.");

  // Browsers won't send JSON here from another site, so only this site's forms can post.
  const isJson = request.headers.get("content-type")?.startsWith("application/json");
  const text = isJson ? await request.text() : "";
  if (text.length > MAX_BODY) return fail(413, "That's too long.");
  const body = parse(text);
  if (!body) return fail(400, "Something was missing. Please try again.");

  try {
    return reply(await accept(new URL(request.url).pathname, body, request, context), 201);
  } catch (error) {
    if (error instanceof Rejected) return fail(error.status, error.message);
    throw error;
  }
}

function parse(text: string): Record<string, unknown> | null {
  try {
    const body = JSON.parse(text);
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

async function accept(
  path: string,
  body: Record<string, unknown>,
  request: Request,
  context: Context,
) {
  switch (path) {
    case "/api/message":
      return sendMessage(body, context);
    case "/api/reply": {
      const isMe = isSignedIn(request, context) && isSameOrigin(request);
      if (body.asAuthor && !isMe) throw new Rejected(401, "Please sign in again to reply.");
      return isMe ? replyAsAuthor(body, context) : replyAsPerson(body, context);
    }
    case "/api/agents/token": {
      const given = await giveToken(body, context);
      recordAgentAction(request, context, "get_token");
      return given;
    }
    case "/api/agents/reply": {
      const sent = await replyAsAgent(body, bearer(request), context);
      recordAgentAction(request, context, "reply_to_post");
      return sent;
    }
    default:
      return leaveNote(body, context);
  }
}
