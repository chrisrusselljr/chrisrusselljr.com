/** Tools for reading, writing and comparing posts, and for putting them on the site. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { OWNER } from "../../../src/config.ts";
import { slugify } from "../../../src/lib/text.ts";
import { Fixable } from "../fixable.ts";
import { announce } from "../posts/announce.ts";
import { countWaiting } from "../posts/changes.ts";
import { Fields, findBlockers, findSuggestions, Note } from "../posts/check.ts";
import { compare } from "../posts/compare.ts";
import { checkLinks } from "../posts/links.ts";
import { openBlobs, openBlog, type Versioned } from "../posts/posts.ts";
import { answer, type Desk, id, version } from "./desk.ts";

/** How much of the text on each side of an edit to show. */
const AROUND = 80;
const shorten = (text: string) =>
  text.length > 1000 ? `${text.slice(0, 500)}\n[…]\n${text.slice(-500)}` : text;

/** The answer to a change. The app wrote the rest, so it doesn't need all of it back. */
const describeChange = ({ post, version }: Versioned, changed: object | string) => ({
  id: post.id,
  version,
  changed,
  mustFixBeforePublishing: findBlockers(post),
  suggestions: findSuggestions(post),
});

/** For every app, whatever it was given. */
export function addReadingTools(server: McpServer, { context, origin, studio, describe }: Desk) {
  server.registerTool(
    "list_posts",
    {
      description:
        "List every draft and published post, newest edit first, without their text. Older posts " +
        "are kept as files, so they aren't here. They're at /blog/posts.json on the site.",
      annotations: { readOnlyHint: true },
    },
    () =>
      answer(async () =>
        Promise.all(
          (await studio.list()).map(async (post) => ({
            id: post.id,
            title: post.title,
            updatedAt: post.updatedAt,
            editedBy: post.editedBy,
            publicUrl: post.live && `${origin}/blog/${post.live.slug}/`,
            hasUnpublishedEdits: (await countWaiting(studio, post)) > 0,
            approvedAt: post.approvedAt ?? null,
          })),
        ),
      ),
  );

  server.registerTool(
    "get_post",
    {
      description:
        "Read one post in full, with its preview link, a check of what to fix before publishing, and " +
        `when ${OWNER} approved it, if this version is approved.`,
      inputSchema: {
        id,
        withoutBody: z
          .boolean()
          .default(false)
          .describe("Leaves out the text, for when you only need the version or the rest."),
      },
      annotations: { readOnlyHint: true },
    },
    ({ id, withoutBody }) =>
      answer(async () => {
        const { body, ...others } = await describe(await studio.get(id));
        return withoutBody ? others : { ...others, body };
      }),
  );

  server.registerTool(
    "list_versions",
    {
      description:
        "See when a post was changed and by whom, newest first, up to 30 earlier copies. Give the " +
        "time of one to read it in full.",
      inputSchema: { id, at: z.string().optional().describe("The time of an earlier copy.") },
      annotations: { readOnlyHint: true },
    },
    ({ id, at }) =>
      answer(async () => {
        if (at) {
          const { title, slug, description, body, editedBy } = await studio.readCopy(id, at);
          return { at, editedBy, title, slug, description, body };
        }
        await studio.get(id); // says so if there's no such post
        return (await studio.history(id)).map(({ at, editedBy }) => ({ at, editedBy }));
      }),
  );

  server.registerTool(
    "compare_draft",
    {
      description:
        "See what changed in a post, without reading it twice. It compares the draft with the " +
        "published post, or with the latest earlier copy if it isn't published. Give times from " +
        "list_versions to compare other copies. In the text, lines that start with - went and " +
        "lines that start with + are new.",
      inputSchema: {
        id,
        from: z
          .string()
          .optional()
          .describe('The older side: "published", or the time of an earlier copy.'),
        to: z
          .string()
          .optional()
          .describe("The newer side: the time of a copy. Otherwise the draft."),
      },
      annotations: { readOnlyHint: true },
    },
    ({ id, from, to }) =>
      answer(async () => {
        const { post } = await studio.get(id);
        const older = from ?? (post.live ? "published" : (await studio.history(id))[0]?.at);
        if (!older) {
          throw new Fixable(
            "This draft has no earlier copy yet. Edits by the same writer within 10 minutes are kept " +
              "as one, so compare it again after a later edit.",
          );
        }
        const readPublished = async () => {
          const published = post.live && (await openBlog(context).get(post.live.slug));
          if (!published) throw new Fixable("That post isn't published.");
          return published;
        };
        const [before, after] = await Promise.all([
          older === "published" ? readPublished() : studio.readCopy(id, older),
          to ? studio.readCopy(id, to) : post,
        ]);
        return { from: older, to: to ?? "draft", ...compare(before, after) };
      }),
  );

  server.registerTool(
    "check_links",
    {
      description:
        "Open every link and picture address in a draft, and list the broken ones. Use it before " +
        'asking for a yes to publish. "unsure" links are often fine, because many sites turn away ' +
        "anything that isn't a person's browser, so say that they're worth opening by hand. It " +
        "covers the first 50 links. Each site sees the link it's sent, so never put anything private " +
        "from a draft in an address.",
      inputSchema: { id },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ id }) =>
      answer(async () => {
        const { post } = await studio.get(id);
        return checkLinks(post.body, origin, openBlobs(context));
      }),
  );
}

/** For apps that may write drafts. */
export function addWritingTools(server: McpServer, { name, studio, did, describe }: Desk) {
  server.registerTool(
    "create_draft",
    {
      description:
        "Start a private draft and get a link that opens it in the editor. Nothing appears on " +
        "the site. Without a slug, the address is made from the title.",
      inputSchema: { ...Fields.partial().shape, note: Note.optional() },
      annotations: { destructiveHint: false },
    },
    ({ title = "", slug = slugify(title), ...fields }) =>
      answer(async () => {
        const created = await studio.create({ title, slug, ...fields });
        await did(`started the draft “${title || "Untitled"}”`);
        return describe(created);
      }),
  );

  server.registerTool(
    "update_draft",
    {
      description:
        "Change parts of a post. Only the fields you send are replaced, and body replaces the " +
        `whole text. Any change takes away ${OWNER}'s approval to publish. Earlier copies are kept, ` +
        "and restore_version brings one back. If the " +
        "post is published, the site keeps the old copy until it's published again. The answer has " +
        "the new version and what to fix, not the whole post.",
      inputSchema: { id, version, ...Fields.partial().shape, note: Note.optional() },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    ({ id, version, ...changes }) =>
      answer(async () => {
        const saved = await studio.update(id, version, changes);
        await did(`edited “${saved.post.title || "Untitled"}”`);
        const { body, ...others } = changes;
        const length = body !== undefined && { body: `Now ${body.length} characters.` };
        return describeChange(saved, { ...others, ...length });
      }),
  );

  server.registerTool(
    "edit_draft",
    {
      description:
        "Change one place in a post and leave the rest exactly as it is. Use it to add an image " +
        "or fix a sentence, instead of sending a long post again with update_draft. It " +
        `takes away ${OWNER}'s approval to publish, like any edit. The answer ` +
        "shows the new text with a little of what's around it.",
      inputSchema: {
        id,
        version,
        find: z
          .string()
          .min(1)
          .max(20_000)
          .describe("Markdown copied exactly from the body. It has to appear only once."),
        replace: z
          .string()
          .max(100_000)
          .describe("What goes there. To add something, repeat what you found and add to it."),
      },
      annotations: { destructiveHint: true },
    },
    ({ id, version, find, replace }) =>
      answer(async () => {
        const { post } = await studio.get(id);
        const [before, after, ...more] = post.body.split(find);
        if (after === undefined) throw new Fixable("That text isn't in the post. See get_post.");
        if (more.length) throw new Fixable("That text appears more than once. Include more.");
        const body = Fields.shape.body.safeParse(before + replace + after);
        if (!body.success) throw new Fixable("That would make the post too long.");
        const saved = await studio.update(id, version, { body: body.data });
        await did(`edited “${saved.post.title || "Untitled"}”`);
        const around = `${before.slice(-AROUND)}${shorten(replace)}${after.slice(0, AROUND)}`;
        return describeChange(saved, around);
      }),
  );

  server.registerTool(
    "restore_version",
    {
      description:
        "Make an earlier copy the current draft. What it replaces is kept as an earlier copy too. " +
        "The site doesn't change until the post is published again.",
      inputSchema: {
        id,
        version,
        at: z.string().describe("The time of the earlier copy, from list_versions."),
      },
      annotations: { destructiveHint: false },
    },
    ({ id, version, at }) =>
      answer(async () => {
        const saved = await studio.restore(id, version, at);
        await did(`brought back an earlier version of “${saved.post.title || "Untitled"}”`);
        return describe(saved);
      }),
  );

  server.registerTool(
    "delete_draft",
    {
      description:
        `Delete a draft that you made to test something, or that ${name} asked you to delete. It can ` +
        "be brought back for 30 days with restore_deleted. A published post has to be unpublished " +
        "first.",
      inputSchema: { id },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      answer(async () => {
        const { post } = await studio.get(id);
        await studio.remove(id);
        await did(`deleted the draft “${post.title || "Untitled"}”`);
        return { deleted: id };
      }),
  );
}

/** For apps that may change what's on the site. */
export function addPublishingTools(
  server: McpServer,
  { context, origin, name, studio, did, describe }: Desk,
) {
  server.registerTool(
    "publish_post",
    {
      description:
        `Put a post on the public site under ${OWNER}'s name, right away. It only works for a version ` +
        `that ${OWNER} approved in the studio, and no tool can approve one. Approving ` +
        "gives the post a new version, so read it again first, with get_post and withoutBody. Only do " +
        `this when ${name} told you to publish it.`,
      inputSchema: { id, version },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    ({ id, version }) =>
      answer(async () => {
        const { post, version: published } = await studio.publish(id, version, true);
        announce(context, post);
        await did(`published “${post.title}”`);
        const { slug, at } = post.live!;
        return { id, version: published, publicUrl: `${origin}/blog/${slug}/`, publishedAt: at };
      }),
  );

  server.registerTool(
    "unpublish_post",
    {
      description:
        "Take a post off the public site and keep it as a draft. Links to it stop working, so " +
        `only do this when ${name} asks.`,
      inputSchema: { id, version },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    ({ id, version }) =>
      answer(async () => {
        const saved = await studio.unpublish(id, version);
        await did(`unpublished “${saved.post.title}”`);
        return describe(saved);
      }),
  );
}
