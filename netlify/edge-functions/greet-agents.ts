/**
 * Greets an AI agent that opens the home page with what it can do here, and how. It's the
 * same guide that anyone can read at /llms.txt.
 *
 * Netlify only runs this when it recognizes an agent, so people never wait for it. An agent
 * that's driving a real browser still gets the page, because it came to see it.
 */
import type { Config } from "@netlify/edge-functions";
import { asMarkdown } from "../lib/as-markdown.ts";

export const config: Config = {
  path: "/",
  method: "GET",
  header: { "netlify-agent-category": "ai-agent" },
  onError: "bypass",
};

export default function greetAgents(request: Request) {
  const isBrowser = request.headers.has("sec-fetch-dest");
  return isBrowser ? undefined : asMarkdown(request);
}
