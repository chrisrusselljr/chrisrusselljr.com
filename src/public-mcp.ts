/** The public MCP server's address and name. The pages and the server share this. */
import { DOMAIN, NAME } from "./config.ts";

export const MCP_PATH = "/agents/mcp";

/** How the MCP server introduces itself, both in its card and once connected. */
export const MCP_SERVER = {
  // Domains are written backwards in these names, such as com.example/public.
  name: `${DOMAIN.split(".").reverse().join(".")}/public`,
  title: NAME,
  version: "1.2.0",
  description: `Read ${NAME}'s resume, posts and projects, reply to posts and send a message.`,
};
