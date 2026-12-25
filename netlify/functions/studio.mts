/**
 * The studio's API. Each part of it is a file in lib/studio-api/.
 *
 * They're one function because Netlify takes about a second to start one that hasn't run for a while.
 * With one each, every page of the studio began with that wait. Signing in and uploads are apart, in
 * submit.mts and media.mts: signing in needs a stricter limit.
 */
import type { Config, Context } from "@netlify/functions";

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

type Part = { default: (request: Request, context: Context) => Promise<Response> };

/** Each is loaded when it's first asked for, so that none waits for what only another one needs. */
const PARTS: Record<string, () => Promise<Part>> = {
  challenge: () => import("../lib/studio-api/account.ts"),
  account: () => import("../lib/studio-api/account.ts"),
  agents: () => import("../lib/studio-api/agents.ts"),
  comments: () => import("../lib/studio-api/comments.ts"),
  connections: () => import("../lib/studio-api/connections.ts"),
  contacts: () => import("../lib/studio-api/contacts.ts"),
  footfall: () => import("../lib/studio-api/footfall.ts"),
  growth: () => import("../lib/studio-api/growth.ts"),
  launches: () => import("../lib/studio-api/launches.ts"),
  people: () => import("../lib/studio-api/people.ts"),
  posts: () => import("../lib/studio-api/posts.ts"),
  readers: () => import("../lib/studio-api/readers.ts"),
  replies: () => import("../lib/studio-api/replies.ts"),
  stats: () => import("../lib/studio-api/stats.ts"),
};

export default async function studio(request: Request, context: Context) {
  const [, , , name] = new URL(request.url).pathname.split("/");
  const part = await PARTS[name]();
  return part.default(request, context);
}
