/**
 * Where posts are kept, in Netlify Blobs.
 *
 *   drafts/<id>             the working copy, which only the studio and Claude read
 *   published/<slug>        a snapshot taken when I publish, which the public pages read
 *   images/<name>           every upload
 *   published-images/<name> the uploads that a published post uses
 *
 * Public pages only ever open the "published" half, so a draft can't leak through them.
 */
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { purgeCache } from "@netlify/cache";
import type { Context } from "@netlify/functions";
import { isLive } from "./auth.ts";
import { type Fields, findBlockers } from "./check.ts";
import { imagesIn } from "./images.ts";

export const CACHE_TAG = "blog";

export interface Post extends Fields {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** The published copy, or null while the post is only a draft. */
  live: { slug: string; firstAt: string; at: string } | null;
}

/** A post and the version it was read at. Saving needs the version, to catch clashes. */
export interface Versioned {
  post: Post;
  version: string;
}

export interface PublishedPost extends Fields {
  id: string;
  publishedAt: string;
  updatedAt: string;
}

/** Something the writer can fix. The message is shown as it is. */
export class PostError extends Error {}

/** Previews get their own store, so testing never touches the live blog. */
export function openBlobs(context: Pick<Context, "deploy">) {
  return getStore({
    name: isLive(context) ? "blog" : "blog-preview",
    consistency: "strong",
  });
}

type Blobs = ReturnType<typeof openBlobs>;

/** The public half: published posts only. */
export function openBlog(context: Pick<Context, "deploy">) {
  const blobs = openBlobs(context);
  return {
    get: (slug: string): Promise<PublishedPost | null> =>
      blobs.get(`published/${slug}`, { type: "json" }),

    /** Newest first. */
    async list() {
      const posts = await readAll<PublishedPost>(blobs, "published/");
      return posts.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    },
  };
}

/** The private half. Callers must check who's asking first. */
export function openStudio(context: Pick<Context, "deploy">) {
  const blobs = openBlobs(context);
  const blog = openBlog(context);

  async function get(id: string): Promise<Versioned> {
    const entry = await blobs.getWithMetadata(`drafts/${id}`, { type: "json" });
    if (!entry?.etag) throw new PostError("That post doesn't exist.");
    return { post: entry.data, version: entry.etag };
  }

  /** Writes only if nobody else has saved since this version was read. */
  async function write(post: Post, version: string): Promise<Versioned> {
    const { modified, etag } = await blobs.setJSON(`drafts/${post.id}`, post, {
      onlyIfMatch: version,
    });
    if (!modified || !etag) {
      throw new PostError("This post was changed somewhere else. Reload it before saving.");
    }
    return { post, version: etag };
  }

  /** Makes the public images match what published posts use, then refreshes the site. */
  async function refreshSite() {
    const wanted = new Set((await blog.list()).flatMap((post) => imagesIn(post.body)));
    const { blobs: current } = await blobs.list({ prefix: "published-images/" });
    const existing = new Set(current.map(({ key }) => key.slice("published-images/".length)));

    for (const name of wanted) {
      if (existing.has(name)) continue;
      const image = await blobs.get(`images/${name}`, { type: "arrayBuffer" });
      if (image) await blobs.set(`published-images/${name}`, image);
    }
    for (const name of existing) {
      if (!wanted.has(name)) await blobs.delete(`published-images/${name}`);
    }
    await refreshCache();
  }

  return {
    get,

    /** Most recently edited first. */
    async list() {
      const posts = await readAll<Post>(blobs, "drafts/");
      return posts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async create(fields: Partial<Fields> = {}): Promise<Versioned> {
      const now = new Date().toISOString();
      const post: Post = {
        id: randomUUID(),
        title: "",
        slug: "",
        description: "",
        body: "",
        ...fields,
        createdAt: now,
        updatedAt: now,
        live: null,
      };
      await blobs.setJSON(`drafts/${post.id}`, post, { onlyIfNew: true });
      return get(post.id);
    },

    async update(id: string, version: string, changes: Partial<Fields>) {
      const { post } = await get(id);
      if (post.live && changes.slug !== undefined && changes.slug !== post.live.slug) {
        throw new PostError("The address can't change while the post is published.");
      }
      return write({ ...post, ...changes, updatedAt: new Date().toISOString() }, version);
    },

    /** Puts the current draft on the site, replacing any earlier published copy. */
    async publish(id: string, version: string) {
      const { post } = await get(id);
      const [blocker] = findBlockers(post);
      if (blocker) throw new PostError(blocker);

      const taken = await blog.get(post.slug);
      if (taken && taken.id !== id) throw new PostError("Another post already has that address.");

      const at = new Date().toISOString();
      const firstAt = post.live?.firstAt ?? at;
      // Saving the draft first proves that this is still the version that was reviewed.
      const saved = await write({ ...post, live: { slug: post.slug, firstAt, at } }, version);
      const { title, slug, description, body } = post;
      const copy: PublishedPost = {
        id,
        title,
        slug,
        description,
        body,
        publishedAt: firstAt,
        updatedAt: at,
      };
      await blobs.setJSON(`published/${slug}`, copy);
      await refreshSite();
      return saved;
    },

    /** Takes a post off the site and keeps the draft. */
    async unpublish(id: string, version: string) {
      const { post } = await get(id);
      if (!post.live) throw new PostError("That post isn't published.");
      const saved = await write({ ...post, live: null }, version);
      await blobs.delete(`published/${post.live.slug}`);
      await refreshSite();
      return saved;
    },

    async remove(id: string) {
      const { post } = await get(id);
      if (post.live) throw new PostError("Unpublish the post before deleting it.");
      await blobs.delete(`drafts/${id}`);
    },
  };
}

/** Whether the draft has edits that aren't on the site yet. */
export const hasUnpublishedEdits = ({ live, updatedAt }: Post) =>
  live !== null && updatedAt > live.at;

async function readAll<T>(blobs: Blobs, prefix: string): Promise<T[]> {
  const { blobs: entries } = await blobs.list({ prefix });
  const items = await Promise.all(
    entries.map(({ key }): Promise<T | null> => blobs.get(key, { type: "json" })),
  );
  return items.filter((item) => item !== null);
}

/** If this fails the post is still published. Cached pages catch up within minutes. */
async function refreshCache() {
  try {
    await purgeCache({ tags: [CACHE_TAG] });
  } catch (error) {
    console.warn("Couldn't refresh cached pages:", (error as Error).message);
  }
}
