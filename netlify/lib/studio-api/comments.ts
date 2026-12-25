/**
 * What people say about my projects, everywhere. Only for me.
 *
 *   GET  /api/studio/comments
 *   PUT  /api/studio/comments    { id, reply?, note?, isDone?, replaces? }    what I'll answer, or that I'm done
 *   POST /api/studio/comments    { check: true }      looks for new ones now
 *   POST /api/studio/comments    { id, message }      answers a reply under one of my posts, right away
 */
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { record } from "../accounts/activity.ts";
import type { Me } from "../accounts/auth.ts";
import { mustBeOwner, signedInOnly } from "../accounts/studio.ts";
import { collectComments } from "../comments/collect.ts";
import { Answer, describeComments, postOnSite, prepareAnswer } from "../comments/comments.ts";
import { fail, reply } from "../http/reply.ts";

const Sent = z.union([
  z.object({ check: z.literal(true) }),
  z.object({ id: z.string().max(300), message: z.string().max(1500) }),
]);

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  mustBeOwner(me);
  if (request.method === "GET") return reply(await describeComments(context));
  if (request.method === "PUT") {
    return reply({ savedAt: await prepareAnswer(Answer.parse(await request.json()), context) });
  }
  if (request.method === "POST") {
    const sent = Sent.parse(await request.json());
    if ("check" in sent) await collectComments(context);
    else {
      await postOnSite(sent.id, sent.message, context);
      await record(context, { who: me.person.name, did: "answered a reply" });
    }
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});
