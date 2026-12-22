/**
 * Receives page views from src/lib/count.ts.
 *
 *   POST /api/count    a View, sent again as the reader gets further
 *
 * It answers 204 whatever happens, because nobody is waiting for the answer.
 */
import type { Config, Context } from "@netlify/functions";
import { isSameOrigin, isSignedIn } from "../lib/auth.ts";
import { readJson } from "../lib/body.ts";
import { openStats, View } from "../lib/stats.ts";

const MAX_LENGTH = 4000;

export const config: Config = { path: "/api/count", method: "POST" };

export default async function count(request: Request, context: Context): Promise<Response> {
  const done = new Response(null, { status: 204 });
  // Netlify labels each request. Scripted browsers and crawlers aren't readers, and nor am I.
  const kind = request.headers.get("netlify-agent-category") ?? "browser";
  if (!kind.startsWith("browser") || !isSameOrigin(request) || isSignedIn(request, context)) {
    return done;
  }

  const view = View.safeParse(await readJson(request, MAX_LENGTH));
  if (view.success) await openStats(context).addView(view.data);
  return done;
}
