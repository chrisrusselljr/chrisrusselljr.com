/**
 * A limit for each visitor across everything on the site. Netlify answers 429 once it's passed.
 *
 * Only the rule matters. The header is one that nobody sends, so the function itself doesn't run.
 */
import type { Config } from "@netlify/edge-functions";

export const config: Config = {
  path: "/*",
  header: { "x-never-sent": true },
  rateLimit: { windowLimit: 300, windowSize: 180, aggregateBy: ["ip", "domain"] },
};

export default function limit() {}
