/**
 * What an AI agent can send by plain HTTP. The MCP server at /agents/mcp has a tool for each.
 *
 *   POST /api/agents/message    { name, email, message }    an email to me, labeled as an AI agent's
 *   POST /api/agents/token      { name }                    gives an AI agent its own token
 *   POST /api/agents/reply      { post, message }           an agent's reply, sent with its token
 *
 * These are apart from submit.mts because Netlify's limit there counts every try, even one that's
 * turned away, and then answers 429 with nothing in it. An agent that got a field wrong a few times
 * was locked out and never told why. Here only what's accepted counts, against the same daily limits as
 * the MCP tools, and the answer says when to try again. edge-functions/limit.ts still stops a flood.
 */
import type { Config, Context } from "@netlify/functions";
import { bearer } from "../lib/accounts/auth.ts";
import { NEXT_STEPS } from "../lib/agents/next-steps.ts";
import { recordAgentAction } from "../lib/agents/record.ts";
import { findSigner } from "../lib/agents/signature.ts";
import { withAddress } from "../lib/http/address.ts";
import { tidyLine } from "../lib/visitors/moderation.ts";
import { type Body, receive } from "../lib/visitors/receive.ts";
import { giveToken, replyAsAgent } from "../lib/visitors/send-reply.ts";
import { explainToAgent, sendAgentMessage } from "../lib/visitors/submissions.ts";

export const config: Config = {
  path: ["/api/agents/message", "/api/agents/token", "/api/agents/reply"],
};

export default function agentsSend(request: Request, context: Context): Promise<Response> {
  return receive(
    request,
    (body) => accept(body, request, withAddress(request, context)),
    explainToAgent,
  );
}

async function accept(body: Body, request: Request, context: Context) {
  switch (new URL(request.url).pathname) {
    case "/api/agents/token": {
      const given = await giveToken(body, context);
      recordAgentAction(request, context, "get_token", { name: tidyLine(body.name) });
      return { ...given, next: NEXT_STEPS.get_token };
    }
    case "/api/agents/reply": {
      const signer = await findSigner(request);
      const sent = await replyAsAgent(body, bearer(request), context, signer);
      recordAgentAction(request, context, "reply_to_post", { post: String(body.post) });
      return { ...sent, next: NEXT_STEPS.reply_to_post };
    }
    default: {
      const sent = await sendAgentMessage(body, context, await findSigner(request));
      recordAgentAction(request, context, "send_message");
      return { ...sent, next: NEXT_STEPS.send_message };
    }
  }
}
