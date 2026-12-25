/**
 * Everything a person can send. What AI agents send has its own addresses, in agents-send.mts.
 *
 *   POST /api/guestbook/sign    { name, message }           shows on the site right away
 *   POST /api/message           { name, email, message }    comes to my inbox only
 *   POST /api/reply             { post, name, message }     shows under the post right away
 *   POST /api/subscribe          { email, page }            asks for new posts by email
 *   POST /api/studio/session    { passkey }                 signs someone in (lib/accounts/session.ts)
 *
 * A note or a reply with { asVisitor } goes by who's signed in with Google (lib/visitors/google.ts).
 *
 * Any of them can also come from an AI agent using the page like a person would. If it signs its
 * requests, lib/agents/signature.ts can tell, and what it sends is labeled.
 *
 * HEAD to any of them only starts this function, while someone is still typing.
 *
 * One function handles them all so that they share one strict limit. Netlify allows two per
 * project, and edge-functions/limit.ts uses the other for the whole site.
 */
import type { Config, Context } from "@netlify/functions";
import { isSameOrigin, whoIs } from "../lib/accounts/auth.ts";
import { session } from "../lib/accounts/session.ts";
import { findSigner } from "../lib/agents/signature.ts";
import { withAddress } from "../lib/http/address.ts";
import { linkAddress, subscribe } from "../lib/stats/remembered.ts";
import { whoIsPosting } from "../lib/visitors/google.ts";
import { type Body, receive } from "../lib/visitors/receive.ts";
import { replyAsAuthor, replyAsPerson, replyAsSigner } from "../lib/visitors/send-reply.ts";
import {
  checkOptionalEmail,
  isBot,
  keepQuietly,
  leaveNote,
  Rejected,
  sendAgentMessage,
  sendMessage,
} from "../lib/visitors/submissions.ts";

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
    "/api/studio/session",
  ],
  // Ten tries every three minutes for each visitor. Netlify answers 429 after that.
  rateLimit: { windowLimit: 10, windowSize: 180, aggregateBy: ["ip", "domain"] },
};

export default async function submit(request: Request, context: Context): Promise<Response> {
  if (request.method === "HEAD") return new Response(null, { status: 204 });
  const { pathname } = new URL(request.url);
  if (pathname === "/api/studio/session") return session(request, context);
  return receive(request, async (body) => {
    const accepted = await accept(pathname, body, request, withAddress(request, context));
    const from = FORMS[pathname];
    if (from && !isBot(body)) {
      await keepQuietly(() => linkAddress(request, context, checkOptionalEmail(body.email), from));
    }
    return accepted;
  });
}

async function accept(path: string, body: Body, request: Request, context: Context) {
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
    default:
      return leaveNote(body, context, signer, await findVisitor(body, request, context));
  }
}

/** Who a note or reply is from, if they chose to post as the Google account they signed in with. */
async function findVisitor(body: Body, request: Request, context: Context) {
  if (!body.asVisitor) return;
  const visitor = await whoIsPosting(request, context);
  if (!visitor) throw new Rejected(401, "Your sign-in ran out. Sign in again, or type your name.");
  return visitor;
}
