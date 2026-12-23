/**
 * The studio's own API for posts. Every route needs a sign-in, a writer can't publish or unpublish,
 * and only I can approve.
 *
 *   GET    /api/studio/posts                  all posts, without their text
 *   POST   /api/studio/posts                  start a draft
 *   GET    /api/studio/posts/:id              one post
 *   PUT    /api/studio/posts/:id              { version, changes }
 *   GET    /api/studio/posts/:id/live         what readers see now
 *   GET    /api/studio/posts/:id/history      when it changed, and who changed it
 *   POST   /api/studio/posts/:id/restore      { version, at }
 *   DELETE /api/studio/posts/:id              delete a draft
 *   POST   /api/studio/posts/:id/approve      { version }, which lets an app publish that version
 *   POST   /api/studio/posts/:id/publish      { version }
 *   POST   /api/studio/posts/:id/undo         { version }, right after publishing it
 *   POST   /api/studio/posts/:id/unpublish    { version }
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { rightsOf } from "../lib/accounts/accounts.ts";
import { record } from "../lib/accounts/activity.ts";
import type { Me } from "../lib/accounts/auth.ts";
import { mustBeOwner, mustHave, signedInOnly } from "../lib/accounts/studio.ts";
import { Fixable } from "../lib/fixable.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { announce } from "../lib/posts/announce.ts";
import { countWaiting } from "../lib/posts/changes.ts";
import { Fields, findBlockers, findSuggestions, Note } from "../lib/posts/check.ts";
import { openStudio, type Post, type Versioned } from "../lib/posts/posts.ts";

export const config: Config = {
  path: ["/api/studio/posts", "/api/studio/posts/:id", "/api/studio/posts/:id/:action"],
};

const Version = z.object({ version: z.string() });
const Update = Version.extend({ changes: Fields.partial().extend({ note: Note.optional() }) });
const Restore = Version.extend({ at: z.string() });

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  const { name } = me.person;
  const studio = openStudio(context, name);
  const { id, action } = context.params;
  const route = [request.method, id && ":id", action].filter(Boolean).join(" ");

  /** What's waiting, and whether it's waiting for whoever is asking. */
  async function waiting(post: Post) {
    const changes = await countWaiting(studio, post);
    const isReady = !findBlockers(post).length;
    const isOut = post.live !== null && !changes;
    // My own half-written draft isn't waiting for me, but one that someone else left is.
    const isMyMove = post.live !== null || isReady || post.editedBy !== name;
    const needsYou =
      !isOut && !post.approvedAt && isMyMove && rightsOf(me.person).includes("publish");
    return { changes, isReady, needsYou };
  }

  const describe = async ({ post, version }: Versioned) =>
    reply({
      post,
      version,
      ...(await waiting(post)),
      blockers: findBlockers(post),
      suggestions: findSuggestions(post),
    });

  switch (route) {
    case "GET": {
      const posts = await studio.list();
      return reply({
        posts: await Promise.all(
          posts.map(async (post) => ({ ...post, body: undefined, ...(await waiting(post)) })),
        ),
      });
    }
    case "POST":
      return describe(await studio.create());
    case "GET :id":
      return describe(await studio.get(id));
    case "PUT :id": {
      const { version, changes } = Update.parse(await request.json());
      return describe(await studio.update(id, version, changes));
    }
    case "GET :id live": {
      const copy = await studio.readLive((await studio.get(id)).post);
      if (!copy) throw new Fixable("That post isn't published.");
      const { title, slug, description, body } = copy;
      return reply({ title, slug, description, body });
    }
    case "GET :id history": {
      const copies = await studio.history(id);
      return reply({ copies: copies.map(({ at, editedBy }) => ({ at, editedBy })) });
    }
    case "POST :id restore": {
      const { version, at } = Restore.parse(await request.json());
      return describe(await studio.restore(id, version, at));
    }
    case "DELETE :id": {
      mustHave(me, "draft");
      const { post } = await studio.get(id);
      await studio.remove(id);
      await record(context, { who: name, did: `deleted the draft “${post.title || "Untitled"}”` });
      return reply({ ok: true });
    }
    // Only this route approves. It takes the studio's cookie, which no app or token has.
    case "POST :id approve": {
      mustBeOwner(me);
      const saved = await studio.approve(id, Version.parse(await request.json()).version);
      await record(context, { who: name, did: `approved “${saved.post.title}”` });
      return describe(saved);
    }
    case "POST :id publish": {
      mustHave(me, "publish");
      const saved = await studio.publish(id, Version.parse(await request.json()).version);
      announce(context, saved.post);
      await record(context, { who: name, did: `published “${saved.post.title}”` });
      return describe(saved);
    }
    case "POST :id undo": {
      mustHave(me, "publish");
      const saved = await studio.undoPublish(id, Version.parse(await request.json()).version);
      await record(context, { who: name, did: `undid publishing “${saved.post.title}”` });
      announce(context, saved.post); // the earlier version, if there was one
      return describe(saved);
    }
    case "POST :id unpublish": {
      mustHave(me, "publish");
      const saved = await studio.unpublish(id, Version.parse(await request.json()).version);
      await record(context, { who: name, did: `unpublished “${saved.post.title}”` });
      return describe(saved);
    }
    default:
      return fail(405, "Not allowed.");
  }
});
