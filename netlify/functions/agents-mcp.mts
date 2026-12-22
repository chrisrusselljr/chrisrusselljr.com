/**
 * The public MCP server, for visiting AI agents. Anyone can connect, with no sign-in.
 *
 * It's separate from my private server at /mcp, and it can only do what's in
 * lib/agent-tools.ts. The tokens it gives out only allow replying to posts, so there's nothing
 * of mine here to break into.
 */
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Config, Context } from "@netlify/functions";
import { buildAgentServer } from "../lib/agent-tools.ts";

export const config: Config = { path: "/agents/mcp" };

export default function agentsMcp(request: Request, context: Context): Promise<Response> {
  const handler = createMcpHandler(() => buildAgentServer(request, context), {
    maxRequestBodySize: 20_000,
    maxSubscriptions: 0, // Nothing here changes, and an open stream would keep the function running.
  });
  return handler.fetch(request);
}
