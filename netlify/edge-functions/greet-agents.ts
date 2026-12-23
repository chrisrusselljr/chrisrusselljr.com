/**
 * Greets an AI agent with what it can do here, and how. The home page becomes the guide that
 * anyone can read at /llms.txt. A post or a project becomes its plain text, with a link to the guide on top,
 * because an agent that's researching something usually lands on a post first.
 *
 * Netlify only runs this when it recognizes an agent, so people never wait for it. An agent
 * that's driving a real browser still gets the page, because it came to see it. So does one that's
 * building a search index, because the page has the title, summary and picture for its results.
 */
import type { Config } from "@netlify/edge-functions";
import { nameAgent, purposeOf } from "../lib/agents/known.ts";
import { asMarkdown } from "../lib/posts/as-markdown.ts";

export const config: Config = {
  path: ["/", "/blog/*", "/projects/*"],
  method: "GET",
  header: { "netlify-agent-category": "ai-agent" },
  onError: "bypass",
};

export default function greetAgents(request: Request) {
  const isBrowser = request.headers.has("sec-fetch-dest");
  const agent = nameAgent(request.headers.get("user-agent"));
  const isIndexing = agent !== null && purposeOf(agent) === "search index";
  return isBrowser || isIndexing ? undefined : asMarkdown(request);
}
