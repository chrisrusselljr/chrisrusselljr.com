/**
 * Looks after replies. Every route needs me to be signed in.
 *
 *   GET    /api/studio/replies                  the latest 200, every agent, and who may reply
 *   PUT    /api/studio/replies                  { from: "everyone" | "people" | "nobody" }
 *   DELETE /api/studio/replies/agents/:agent    block an agent and take down what it wrote
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { FILE_POSTS } from "../lib/check.ts";
import { openBlog } from "../lib/posts.ts";
import { openReplies, WhoMayReply } from "../lib/replies.ts";
import { fail, reply } from "../lib/reply.ts";
import { ownerOnly } from "../lib/studio.ts";

export const config: Config = {
  path: ["/api/studio/replies", "/api/studio/replies/agents/:agent"],
};

const Settings = z.object({ from: WhoMayReply });

export default ownerOnly(async (request: Request, context: Context) => {
  const store = openReplies(context);
  const { agent } = context.params;

  if (request.method === "GET" && !agent) {
    const [replies, agents, from, posts] = await Promise.all([
      store.listAll(),
      store.listAgents(),
      store.whoMayReply(),
      openBlog(context).list(),
    ]);
    const titles = new Map(Object.entries(FILE_POSTS));
    for (const { slug, title } of posts) titles.set(slug, title);
    return reply({
      from,
      agents,
      replies: replies.map((entry) => ({
        ...entry,
        post: { slug: entry.post, title: titles.get(entry.post) ?? entry.post },
      })),
    });
  }
  if (request.method === "PUT" && !agent) {
    const { from } = Settings.parse(await request.json());
    await store.setWhoMayReply(from);
    return reply({ from });
  }
  if (request.method === "DELETE" && agent) {
    await store.blockAgent(agent);
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});
