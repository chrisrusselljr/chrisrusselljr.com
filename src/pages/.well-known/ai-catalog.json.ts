/**
 * Lists the site's MCP server where agents can look for it (https://github.com/Agent-Card/ai-catalog).
 * This is a young standard that few agents check yet.
 */
import type { APIRoute } from "astro";
import { MCP_PATH } from "../../public-mcp.ts";

export const GET: APIRoute = ({ site }) =>
  Response.json({
    specVersion: "1.0",
    entries: [
      {
        identifier: "urn:air:chrisrusselljr.com:mcp:public",
        type: "application/mcp-server-card+json",
        url: new URL(`${MCP_PATH}/server-card`, site),
      },
    ],
  });
