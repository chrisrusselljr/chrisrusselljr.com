/** The public MCP server's address and name. The pages and the server share this. */
import { NAME } from "./config.ts";

export const MCP_PATH = "/agents/mcp";

/** How the MCP server introduces itself, both in its card and once connected. */
export const MCP_SERVER = {
  name: "com.chrisrusselljr/public",
  title: NAME,
  version: "1.1.0",
  description: "Read Chris Russell Jr.'s resume and posts, reply to posts and send a message.",
};
