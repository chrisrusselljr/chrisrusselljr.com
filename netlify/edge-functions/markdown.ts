/**
 * Gives the home page as Markdown to agents that ask for it, as Claude Code does.
 * Browsers never ask for Markdown, so this doesn't run for people.
 */
import type { Config } from "@netlify/edge-functions";

export const config: Config = {
  path: "/",
  method: "GET",
  header: { accept: "text/markdown" },
};

export default async function markdown(request: Request) {
  const guide = await fetch(new URL("/llms.txt", request.url));
  if (!guide.ok) return; // Carry on to the normal page.
  return new Response(guide.body, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept" },
  });
}
