/**
 * The numbers behind /studio/stats/. Only people who can sign in can read them.
 *
 *   GET /api/studio/stats?days=30                  the whole site
 *   GET /api/studio/stats?days=30&path=/blog/x/    one post, part by part
 */
import type { Config, Context } from "@netlify/functions";
import { fail, reply } from "../lib/http/reply.ts";
import { StatsRequest, summarize, summarizePost } from "../lib/stats/report.ts";
import { signedInOnly } from "../lib/accounts/studio.ts";

export const config: Config = { path: "/api/studio/stats" };

export default signedInOnly(async (request: Request, context: Context) => {
  if (request.method !== "GET") return fail(405, "Not allowed.");
  const { searchParams, origin } = new URL(request.url);
  const { days, path } = StatsRequest.parse(Object.fromEntries(searchParams));
  if (!path) return reply(await summarize(context, days));

  const post = await summarizePost(context, days, path, origin);
  return post ? reply(post) : fail(404, "Nobody has read that post in this time.");
});
