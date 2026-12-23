/**
 * Gives a page as Markdown to agents that ask for it, as Claude Code does. The home page
 * becomes the guide for agents, and a post or a project becomes its plain text.
 * Browsers never ask for Markdown, so this doesn't run for people.
 */
import type { Config } from "@netlify/edge-functions";
import { asMarkdown } from "../lib/posts/as-markdown.ts";

export const config: Config = {
  path: ["/", "/blog/*", "/projects/*"],
  method: "GET",
  header: { accept: "text/markdown" },
  onError: "bypass", // they get the normal page instead
};

export default asMarkdown;
