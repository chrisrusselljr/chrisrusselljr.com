/**
 * Counts pages and files opened by AI agents. They don't run scripts, so the counter in
 * src/scripts/count.ts never sees them, and cached pages never reach a function.
 *
 * Netlify only runs this when it recognizes an agent or crawler, so people never wait for it.
 */
import type { Config, Context } from "@netlify/edge-functions";
import { nameAgent } from "../lib/agents/known.ts";
import { findSigner } from "../lib/agents/signature.ts";
import { sendAgentVisit } from "../lib/stats/footfall.ts";
import { openStats, TEST } from "../lib/stats/stats.ts";
import { countryOf } from "../lib/stats/device.ts";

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

  const { pathname, searchParams } = new URL(request.url);
  if (searchParams.get("utm_source") === TEST) return;
  const path = pathname.replace(/[^\w./-]/g, "").slice(0, 100);
  const asMarkdown = path === "/" && request.headers.get("accept")?.includes("text/markdown");
  context.waitUntil(
    findSigner(request)
      .then((verifiedAs) => {
        const used = asMarkdown ? "/ (as Markdown)" : path;
        const visit = { agent, used, verifiedAs, country: countryOf(context) };
        return Promise.all([
          openStats(context).addAgentRequest({
            ...visit,
            userAgent: request.headers.get("user-agent")?.slice(0, 300),
            from: withoutQuery(request.headers.get("referer")),
          }),
          sendAgentVisit(request, context, visit),
        ]);
      })
      .catch((error: Error) => console.warn("Couldn't count an agent:", error.message)),
  );
}

/** The site and page an agent came from. The rest of the address can hold what someone searched for. */
function withoutQuery(referer: string | null) {
  const url = referer && URL.canParse(referer) ? new URL(referer) : null;
  return url ? (url.host + url.pathname).slice(0, 200) : undefined;
}
