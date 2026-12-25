/**
 * The studio's API. Each part of it is a file in lib/studio-api/.
 *
 * They're one function because Netlify takes about a second to start one that hasn't run for a while.
 * With one each, every page of the studio began with that wait. Signing in and uploads are apart, in
 * submit.mts and media.mts: signing in needs a stricter limit.
 *
 * HEAD only starts it, for someone who may be about to open the studio.
 *
 * It has to stay light, because all of it loads at the start. A big package that few requests need is
 * imported where it's used, as in lib/posts/markdown.ts. Importing one of our own files that way does
 * nothing: Netlify joins them into one and moves their packages to the top.
 */
import type { Config, Context } from "@netlify/functions";
import account from "../lib/studio-api/account.ts";
import agents from "../lib/studio-api/agents.ts";
import comments from "../lib/studio-api/comments.ts";
import connections from "../lib/studio-api/connections.ts";
import contacts from "../lib/studio-api/contacts.ts";
import footfall from "../lib/studio-api/footfall.ts";
import growth from "../lib/studio-api/growth.ts";
import launches from "../lib/studio-api/launches.ts";
import people from "../lib/studio-api/people.ts";
import posts from "../lib/studio-api/posts.ts";
import readers from "../lib/studio-api/readers.ts";
import replies from "../lib/studio-api/replies.ts";
import stats from "../lib/studio-api/stats.ts";

export const config: Config = {
  path: [
    "/api/studio/challenge",
    "/api/studio/account",
    "/api/studio/account/:part",
    "/api/studio/agents",
    "/api/studio/comments",
    "/api/studio/connections",
    "/api/studio/connections/:id",
    "/api/studio/contacts",
    "/api/studio/footfall",
    "/api/studio/growth",
    "/api/studio/launches",
    "/api/studio/people",
    "/api/studio/people/:id",
    "/api/studio/posts",
    "/api/studio/posts/:id",
    "/api/studio/posts/:id/:action",
    "/api/studio/readers",
    "/api/studio/replies",
    "/api/studio/replies/agents/:agent",
    "/api/studio/stats",
  ],
};

const PARTS: Record<string, (request: Request, context: Context) => Promise<Response>> = {
  challenge: account,
  account,
  agents,
  comments,
  connections,
  contacts,
  footfall,
  growth,
  launches,
  people,
  posts,
  readers,
  replies,
  stats,
};

export default async function studio(request: Request, context: Context) {
  if (request.method === "HEAD") return new Response(null, { status: 204 });
  const [, , , name] = new URL(request.url).pathname.split("/");
  return PARTS[name](request, context);
}
