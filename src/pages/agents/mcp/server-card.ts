/** Tells MCP clients how to connect (https://modelcontextprotocol.io/seps/2127-mcp-server-cards). */
import type { APIRoute } from "astro";
import { MCP_PATH, MCP_SERVER } from "../../../public-mcp.ts";

export const GET: APIRoute = ({ site }) =>
  Response.json({
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    ...MCP_SERVER,
    websiteUrl: site,
    remotes: [{ type: "streamable-http", url: new URL(MCP_PATH, site) }],
  });
