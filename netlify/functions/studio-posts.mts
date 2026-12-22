/**
 * The studio's own API for posts. Every route needs me to be signed in.
 *
 *   GET    /api/studio/posts                  all posts, without their text
 *   POST   /api/studio/posts                  start a draft
 *   GET    /api/studio/posts/:id              one post
 *   PUT    /api/studio/posts/:id              { version, changes }
 *   DELETE /api/studio/posts/:id              delete a draft
 *   POST   /api/studio/posts/:id/publish      { version }
 *   POST   /api/studio/posts/:id/unpublish    { version }
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { Fields, findBlockers, findSuggestions } from "../lib/check.ts";
import { hasUnpublishedEdits, openStudio, type Versioned } from "../lib/posts.ts";
import { fail, reply } from "../lib/reply.ts";
import { ownerOnly } from "../lib/studio.ts";

export const config: Config = {
  path: ["/api/studio/posts", "/api/studio/posts/:id", "/api/studio/posts/:id/:action"],
};

const Version = z.object({ version: z.string() });
const Update = Version.extend({ changes: Fields.partial() });

export default ownerOnly(async (request: Request, context: Context) => {
  const studio = openStudio(context);
  const { id, action } = context.params;
  const route = [request.method, id && ":id", action].filter(Boolean).join(" ");

  switch (route) {
    case "GET": {
      const posts = await studio.list();
      return reply({
        posts: posts.map((post) => ({
          ...post,
          body: undefined,
          edited: hasUnpublishedEdits(post),
        })),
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
    case "DELETE :id":
      await studio.remove(id);
      return reply({ ok: true });
    case "POST :id publish":
      return describe(await studio.publish(id, Version.parse(await request.json()).version));
    case "POST :id unpublish":
      return describe(await studio.unpublish(id, Version.parse(await request.json()).version));
    default:
      return fail(405, "Not allowed.");
  }
});

function describe({ post, version }: Versioned) {
  return reply({
    post,
    version,
    edited: hasUnpublishedEdits(post),
    blockers: findBlockers(post),
    suggestions: findSuggestions(post),
  });
}
