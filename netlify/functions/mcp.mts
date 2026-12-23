/** The address Claude and other apps connect to: /mcp. The tools themselves are in lib/studio-tools/index.ts. */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Config, Context } from "@netlify/functions";
import { openConnections } from "../lib/accounts/connections.ts";
import { fail } from "../lib/http/reply.ts";
import { buildServer } from "../lib/studio-tools/index.ts";

export const config: Config = { path: "/mcp" };

export default async function mcp(request: Request, context: Context): Promise<Response> {
  const { origin } = new URL(request.url);
  const caller = await openConnections(context).find(request);
  if (!caller) {
    const response = fail(401, "Connect first, or send an access token.");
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
  return transport.handleRequest(request);
}
