/**
 * Receives page views from src/scripts/count.ts.
 *
 *   POST /api/count    a View, sent again as the reader gets further
 *
 * A reader who said I can remember them sends their cookie too, and then it goes in their history.
 * It answers 204 whatever happens, because nobody is waiting for the answer.
 */
import type { Config, Context } from "@netlify/functions";
import { isSameOrigin, whoIs } from "../lib/accounts/auth.ts";
import { readJson } from "../lib/http/body.ts";
import { findReader, openRemembered, saysNo } from "../lib/stats/remembered.ts";
import { openStats, TEST, View } from "../lib/stats/stats.ts";
import { describeVisitor } from "../lib/stats/device.ts";

const MAX_LENGTH = 4000;

export const config: Config = { path: "/api/count", method: "POST" };

export default async function count(request: Request, context: Context): Promise<Response> {
  const done = new Response(null, { status: 204 });
  // Netlify labels each request. Scripted browsers and crawlers aren't readers, and nor is
  // anyone who works on the site.
  const kind = request.headers.get("netlify-agent-category") ?? "browser";
  if (!kind.startsWith("browser") || !isSameOrigin(request) || saysNo(request)) return done;
  if (await whoIs(request, context)) return done;

  const view = View.safeParse(await readJson(request, MAX_LENGTH));
  if (!view.success || view.data.source === TEST) return done;
  const visitor = describeVisitor(request, context);
  const { id, day, ...seen } = view.data;
  const reader = await findReader(request, context);
  await Promise.all([
    openStats(context).addView(view.data, visitor),
    reader &&
      isRecent(day) &&
      openRemembered(context).addVisit(reader, id, day, {
        ...seen,
        ...visitor,
        city: context.geo?.city,
        at: new Date().toISOString(),
      }),
  ]);
  return done;
}

/** Today, or yesterday for a page left open past midnight. */
const isRecent = (day: string) => Math.abs(Date.now() - Date.parse(day)) < 2 * 86_400_000;
