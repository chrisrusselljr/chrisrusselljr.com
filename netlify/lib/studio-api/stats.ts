/**
 * The numbers behind /studio/stats/. Only people who can sign in can read them.
 *
 *   GET /api/studio/stats?days=30                  the whole site
 *   GET /api/studio/stats?days=30&path=/blog/x/    one post, part by part
 */
import type { Context } from "@netlify/functions";
import { fail, reply } from "../http/reply.ts";
import type { Me } from "../accounts/auth.ts";
import { describeWebsite } from "../progress/website.ts";
import { StatsRequest, summarizePost } from "../stats/report.ts";
import { signedInOnly } from "../accounts/studio.ts";

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  if (request.method !== "GET") return fail(405, "Not allowed.");
  const { searchParams, origin } = new URL(request.url);
  const { days, path } = StatsRequest.parse(Object.fromEntries(searchParams));
  if (!path) return reply(await describeWebsite(context, days, me.person.role === "owner"));

  const post = await summarizePost(context, days, path, origin);
  return post ? reply(post) : fail(404, "Nobody has read that post in this time.");
});
