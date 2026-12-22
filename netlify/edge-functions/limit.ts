/**
 * A limit for each visitor across everything on the site: pages, files, the API and AI agents.
 * A page is about ten requests, so nobody reading gets near it. Past it, Netlify answers 429
 * for up to three minutes, before any other code runs.
 *
 * The rule is the whole point, and the function does nothing. It's here because Netlify only
 * applies a rule to everything when an edge function has it: one in netlify.toml let a flood through.
 */
import type { Config } from "@netlify/edge-functions";

export const config: Config = {
  path: "/*",
  rateLimit: { windowLimit: 300, windowSize: 180, aggregateBy: ["ip", "domain"] },
  onError: "bypass",
};

export default function limit() {}
