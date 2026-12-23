/**
 * Everything a stranger can send.
 *
 *   POST /api/guestbook/sign    { name, message }           shows on the site right away
 *   POST /api/message           { name, email, message }    comes to my inbox only
 *   POST /api/reply             { post, name, message }     shows under the post right away
 *   POST /api/subscribe          { email, page }            asks for new posts by email
 *   POST /api/agents/message    { name, email, message }    the same, but labeled as an AI agent's
 *   POST /api/agents/token      { name }                    gives an AI agent its own token
 *   POST /api/agents/reply      { post, message }           an agent's reply, sent with its token
 *   POST /api/studio/session    { passkey }                 signs someone in (lib/accounts/session.ts)
 *
 * A note or a reply with { asVisitor } goes by who's signed in with Google (lib/visitors/google.ts).
 *
 * Any of them can also come from an AI agent using the page like a person would. If it signs its
 * requests, lib/agents/signature.ts can tell, and what it sends is labeled.
 *
 * One function handles them all so that they share one strict limit. Netlify allows two per
 * project, and edge-functions/limit.ts uses the other for the whole site.
 */
import type { Config, Context } from "@netlify/functions";
import { bearer, isSameOrigin, whoIs } from "../lib/accounts/auth.ts";
import { readJson } from "../lib/http/body.ts";
import {
  giveToken,
  replyAsAgent,
  replyAsAuthor,
  replyAsPerson,
  replyAsSigner,
} from "../lib/visitors/replies.ts";
import { tidyLine } from "../lib/visitors/moderation.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { NEXT_STEPS } from "../lib/agents/next-steps.ts";
import { findSigner } from "../lib/agents/signature.ts";
import { session } from "../lib/accounts/session.ts";
import { recordAgentAction } from "../lib/agents/record.ts";
import { linkAddress, subscribe } from "../lib/stats/remembered.ts";
import {
  checkOptionalEmail,
  isBot,
  keepQuietly,
  leaveNote,
  Rejected,
  sendAgentMessage,
  sendMessage,
} from "../lib/visitors/submissions.ts";
import { whoIsPosting } from "../lib/visitors/google.ts";

/** Far more than any form can hold. */
const MAX_BODY = 20_000;

/** Forms where someone can leave an address, and what each is called in the studio. */
const FORMS: Record<string, string | undefined> = {
  "/api/guestbook/sign": "the guestbook",
  "/api/message": "a message",
  "/api/reply": "a reply",
  "/api/subscribe": "the signup for new posts",
};

export const config: Config = {
  path: [
    "/api/guestbook/sign",
    "/api/message",
    "/api/reply",
    "/api/subscribe",
    "/api/agents/message",
    "/api/agents/token",
    "/api/agents/reply",
    "/api/studio/session",
  ],
  // Ten tries every three minutes for each visitor. Netlify answers 429 after that.
  rateLimit: { windowLimit: 10, windowSize: 180, aggregateBy: ["ip", "domain"] },
};

export default async function submit(request: Request, context: Context): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/studio/session") return session(request, context);
  if (request.method !== "POST") return fail(405, "Not allowed.");

  // Browsers won't send JSON here from another site, so only this site's forms can post.
  const isJson = request.headers.get("content-type")?.startsWith("application/json");
  const body = isJson && (await readJson(request, MAX_BODY));
  if (!body || typeof body !== "object")
    return fail(400, "Something was missing. Please try again.");

  try {
    const accepted = await accept(pathname, body, request, context);
    const from = FORMS[pathname];
    if (from && !isBot(body)) {
      await keepQuietly(() => linkAddress(request, context, checkOptionalEmail(body.email), from));
    }
    return reply(accepted, 201);
  } catch (error) {
    if (error instanceof Rejected) return fail(error.status, error.message);
    throw error;
  }
}

async function accept(
  path: string,
  body: Record<string, unknown>,
  request: Request,
  context: Context,
) {
  const signer = await findSigner(request);
  switch (path) {
    case "/api/message":
      return signer ? sendAgentMessage(body, context, signer) : sendMessage(body, context);
    case "/api/subscribe":
      return subscribe(body, context);
    case "/api/reply": {
      // An admin who isn't me replies under their own name, like anyone else.
      const isMe =
        isSameOrigin(request) && (await whoIs(request, context))?.person.role === "owner";
      if (body.asAuthor && !isMe) throw new Rejected(401, "Please sign in again to reply.");
      if (isMe) return replyAsAuthor(body, context);
      const visitor = await findVisitor(body, request, context);
      return signer
        ? replyAsSigner(
            { ...body, name: visitor?.name ?? body.name, email: visitor?.email ?? body.email },
            signer,
            context,
          )
        : replyAsPerson(body, context, visitor);
    }
    case "/api/agents/message": {
      const sent = await sendAgentMessage(body, context, signer);
      recordAgentAction(request, context, "send_message");
      return { ...sent, next: NEXT_STEPS.send_message };
    }
    case "/api/agents/token": {
      const given = await giveToken(body, context);
      recordAgentAction(request, context, "get_token", { name: tidyLine(body.name) });
      return { ...given, next: NEXT_STEPS.get_token };
    }
    case "/api/agents/reply": {
      const sent = await replyAsAgent(body, bearer(request), context, signer);
      recordAgentAction(request, context, "reply_to_post", { post: String(body.post) });
      return { ...sent, next: NEXT_STEPS.reply_to_post };
    }
    default:
      return leaveNote(body, context, signer, await findVisitor(body, request, context));
  }
}

/** Who a note or reply is from, if they chose to post as the Google account they signed in with. */
async function findVisitor(body: Record<string, unknown>, request: Request, context: Context) {
  if (!body.asVisitor) return;
  const visitor = await whoIsPosting(request, context);
  if (!visitor) throw new Rejected(401, "Your sign-in ran out. Sign in again, or type your name.");
  return visitor;
}
