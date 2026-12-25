/**
 * The public MCP server, for visiting AI agents. Anyone can connect, with no sign-in.
 *
 * It's separate from my private server at /mcp, and it can only do what's in
 * lib/agents/tools.ts. The tokens it gives out only allow replying to posts, so there's nothing
 * of mine here to break into.
 */
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Config, Context } from "@netlify/functions";
import { buildAgentServer } from "../lib/agents/tools.ts";
import { withAddress } from "../lib/http/address.ts";
import { readJson } from "../lib/http/body.ts";
import { recordAgentAction } from "../lib/agents/record.ts";

const MAX_BODY = 20_000;

export const config: Config = { path: "/agents/mcp" };

/** Lets an agent that runs in a web page use this from any site. Nothing here goes by a cookie. */
const OPEN = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "MCP-Protocol-Version, Mcp-Session-Id",
};

export default async function agentsMcp(request: Request, context: Context): Promise<Response> {
  const isAsking = request.method === "OPTIONS";
  const response = isAsking
    ? new Response(null, { status: 204, headers: whatMayBeSent(request) })
    : await answer(request, withAddress(request, context));
  for (const [name, value] of Object.entries(OPEN)) response.headers.set(name, value);
  return response;
}

/** Any header is fine. MCP keeps adding its own, and "*" wouldn't cover the one with a token. */
const whatMayBeSent = (request: Request) => ({
  "Access-Control-Allow-Methods": "POST",
  "Access-Control-Allow-Headers":
    request.headers.get("access-control-request-headers") ?? "Content-Type",
  "Access-Control-Max-Age": "86400",
  Vary: "Access-Control-Request-Headers",
});

async function answer(request: Request, context: Context) {
  const { method, client } = await readHello(request.clone());
  if (method === "initialize") recordAgentAction(request, context, "connect", { client });

  const handler = createMcpHandler(() => buildAgentServer(request, context, client), {
    maxRequestBodySize: MAX_BODY,
    maxSubscriptions: 0, // Nothing here changes, and an open stream would keep the function running.
  });
  return handler.fetch(request);
}

/**
 * What an MCP client calls itself, like "claude-code 2.1". Older clients say it once, when they
 * connect. Newer ones never connect, and say it with every request instead.
 */
async function readHello(request: Request) {
  const { method, params } = (await readJson(request, MAX_BODY)) ?? {};
  const info = params?.clientInfo ?? params?._meta?.["io.modelcontextprotocol/clientInfo"];
  const words = [info?.name, info?.version].filter((word) => typeof word === "string");
  const client =
    words
      .join(" ")
      .replace(/[^\w ./@-]/g, "")
      .slice(0, 60) || undefined;
  return { method, client };
}
