/** Where AI agents find things on the site. The pages and the public MCP server share this. */
import { NAME } from "./config.ts";

export const MCP_PATH = "/agents/mcp";

/** How the MCP server introduces itself, both in its card and once connected. */
export const MCP_SERVER = {
  name: "com.chrisrusselljr/public",
  title: NAME,
  version: "1.0.0",
  description: "Read Chris Russell Jr.'s resume and send Chris a message.",
};
