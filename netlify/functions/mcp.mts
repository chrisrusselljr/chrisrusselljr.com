/** The address Claude and other apps connect to: /mcp. The tools themselves are in lib/studio-tools/. */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { OWNER } from "../../src/config.ts";
import { MCP_PATH } from "../../src/public-mcp.ts";
import { openConnections } from "../lib/accounts/connections.ts";
import { fail } from "../lib/http/reply.ts";
import { buildServer } from "../lib/studio-tools/index.ts";

const ToolCall = z.object({
  method: z.literal("tools/call"),
  params: z.object({ name: z.string().regex(/^\w{1,60}$/) }),
});

export const config: Config = { path: "/mcp" };

export default async function mcp(request: Request, context: Context): Promise<Response> {
  const { origin } = new URL(request.url);
  const caller = await openConnections(context).find(request);
  if (!caller) {
    const response = fail(
      401,
      `This is ${OWNER}'s private server. AI agents can use the public one, with no sign-in, at ` +
        `${origin}${MCP_PATH}. If ${OWNER} let you in here, connect first, or send an access token.`,
    );
    const metadata = `${origin}/.well-known/oauth-protected-resource`;
    response.headers.set("WWW-Authenticate", `Bearer resource_metadata="${metadata}"`);
    return response;
  }
  // Anything else would hold a stream open, which a function can't do.
  if (request.method !== "POST") return fail(405, "Not allowed.");

  const server = buildServer(context, origin, caller);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const tool = await toolIn(request);
  const start = performance.now();
  const response = await transport.handleRequest(request);
  // Netlify's own log has the time of each request, but not which tool it was for.
  if (tool) console.log(`${tool} took ${Math.round(performance.now() - start)} ms`);
  return response;
}

/** The tool that a request is for, if it's for one. */
async function toolIn(request: Request) {
  const { data } = ToolCall.safeParse(
    await request
      .clone()
      .json()
      .catch(() => null),
  );
  return data?.params.name;
}
