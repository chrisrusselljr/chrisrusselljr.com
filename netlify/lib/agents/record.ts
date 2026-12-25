/**
 * Records what an AI agent did with one of the site's tools, and everything it said about itself.
 * It runs after the reply and never fails, so a tool doesn't have to wait for it or worry about it.
 */
import type { Context } from "@netlify/functions";
import { nameAgent } from "./known.ts";
import { bearer } from "../accounts/auth.ts";
import { openReplies } from "../visitors/replies.ts";
import { findSigner } from "./signature.ts";
import { sendAgentVisit } from "../stats/footfall.ts";
import { openStats } from "../stats/stats.ts";
import { countryOf } from "../stats/device.ts";

interface Details {
  /** The name it's taking, when it asks for a token. */
  name?: string;
  /** Its token, if that didn't come in a header. */
  token?: string;
  /** What its MCP client calls itself. */
  client?: string;
  /** The post it was about. */
  post?: string;
}

export function recordAgentAction(
  request: Request,
  context: Context,
  used: string,
  { name, token = bearer(request), client, post }: Details = {},
) {
  const userAgent = request.headers.get("user-agent");
  async function record() {
    const [verifiedAs, holder] = await Promise.all([
      findSigner(request),
      token ? openReplies(context).findAgent(token) : null,
    ]);
    const agent = nameAgent(userAgent) ?? client?.replace(/ [\d.]+$/, "") ?? "Other";
    const visit = { agent, used, verifiedAs, country: countryOf(context) };
    await Promise.all([
      openStats(context).addAgentRequest({
        ...visit,
        name: name ?? holder?.name,
        client,
        post,
        userAgent: userAgent?.slice(0, 300),
      }),
      sendAgentVisit(request, context, visit),
    ]);
  }
  context.waitUntil(
    record().catch((error: Error) => console.warn("Couldn't count an agent:", error.message)),
  );
}
