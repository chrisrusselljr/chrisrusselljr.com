/**
 * Greets an AI agent with what it can do here, and how. The home page becomes the guide that
 * anyone can read at /llms.txt. A post becomes its plain text, with a link to the guide on top,
 * because an agent that's researching something usually lands on a post first.
 *
 * Netlify only runs this when it recognizes an agent, so people never wait for it. An agent
 * that's driving a real browser still gets the page, because it came to see it.
 */
import type { Config } from "@netlify/edge-functions";
import { asMarkdown } from "../lib/as-markdown.ts";

export const config: Config = {
  path: ["/", "/blog/*"],
  method: "GET",
  header: { "netlify-agent-category": "ai-agent" },
  onError: "bypass",
};

export default function greetAgents(request: Request) {
  const isBrowser = request.headers.has("sec-fetch-dest");
  return isBrowser ? undefined : asMarkdown(request);
}
