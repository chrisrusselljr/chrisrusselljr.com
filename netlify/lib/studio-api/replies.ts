/**
 * Looks after replies. Every route needs a sign-in, and a writer can only read.
 *
 *   GET    /api/studio/replies                  the latest 200, every agent, and who may reply
 *   PUT    /api/studio/replies                  { from: "everyone" | "people" | "nobody" }
 *   DELETE /api/studio/replies/agents/:agent    block an agent and take down what it wrote
 */
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { record } from "../accounts/activity.ts";
import type { Me } from "../accounts/auth.ts";
import { mustHave, signedInOnly } from "../accounts/studio.ts";
import { fail, reply } from "../http/reply.ts";
import { openBlog, titlesOf } from "../posts/posts.ts";
import { openReplies, WhoMayReply } from "../visitors/replies.ts";

const Settings = z.object({ from: WhoMayReply });

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  const store = openReplies(context);
  const { agent } = context.params;

  if (request.method === "GET" && !agent) {
    const [replies, agents, from, posts] = await Promise.all([
      store.listAll(),
      store.listAgents(),
      store.whoMayReply(),
      openBlog(context).list(),
    ]);
    const titles = titlesOf(posts);
    return reply({
      from,
      agents,
      replies: replies.map((entry) => ({
        ...entry,
        post: { slug: entry.post, title: titles.get(entry.post) ?? entry.post },
      })),
    });
  }
  mustHave(me, "moderate");
  const who = me.person.name;
  if (request.method === "PUT" && !agent) {
    const { from } = Settings.parse(await request.json());
    await store.setWhoMayReply(from);
    await record(context, { who, did: `let ${from} reply to posts` });
    return reply({ from });
  }
  if (request.method === "DELETE" && agent) {
    if (!(await store.blockAgent(agent))) return fail(404, "There's no agent with that id.");
    await record(context, { who, did: "blocked an AI agent and deleted its replies" });
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});
