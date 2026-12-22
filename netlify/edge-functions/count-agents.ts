/**
 * Counts pages and files opened by AI agents. They don't run scripts, so the counter in
 * src/lib/count.ts never sees them, and cached pages never reach a function.
 *
 * Netlify only runs this when it recognizes an agent or crawler, so people never wait for it.
 */
import type { Config, Context } from "@netlify/edge-functions";
import { nameAgent } from "../lib/agents.ts";
import { openStats } from "../lib/stats.ts";

export const config: Config = {
  path: "/*",
  excludedPath: [
    "/api/*",
    "/mcp",
    "/oauth/*",
    "/studio/*",
    "/media/*",
    "/images/*",
    "/fonts/*",
    "/_astro/*",
    "/.netlify/*",
    "/.well-known/oauth-*",
  ],
  method: "GET",
  header: { "netlify-agent-category": "(ai-agent|crawler)" },
  onError: "bypass",
};

export default function countAgents(request: Request, context: Context) {
  const isAi = /ai-agent|;\s*ai/.test(request.headers.get("netlify-agent-category") ?? "");
  const agent = nameAgent(request.headers.get("user-agent")) ?? (isAi ? "Other" : null);
  if (!agent) return; // an ordinary search engine

  const path = new URL(request.url).pathname.replace(/[^\w./-]/g, "").slice(0, 100);
  const asMarkdown = path === "/" && request.headers.get("accept")?.includes("text/markdown");
  context.waitUntil(
    openStats(context)
      .addAgentRequest({ agent, used: asMarkdown ? "/ (as Markdown)" : path })
      .catch((error: Error) => console.warn("Couldn't count an agent:", error.message)),
  );
}
