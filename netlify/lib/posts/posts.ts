/**
 * Where posts are kept, in Netlify Blobs.
 *
 *   drafts/<id>             the working copy, which only the studio and connected apps read
 *   history/<id>/<time>_<author>    earlier copies of the draft
 *   deleted/...             drafts deleted in the last 30 days. lib/storage/trash.ts explains it
 *   published/<slug>        a snapshot taken when I publish, which the public pages read
 *   images/<name>           every upload
 *   published-images/<name> the uploads that a published post uses
 *
 * Public pages only ever open the "published" half, so a draft can't leak through them.
 */
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { isLive } from "../accounts/auth.ts";
import { refreshCache } from "../http/cache.ts";
import { type Fields, findBlockers } from "./check.ts";
import { imagesIn } from "./images.ts";
import { openTrash } from "../storage/trash.ts";

export const CACHE_TAG = "blog";

/** Who made a change: a person in the studio, or an app. "Claude" alone is mine. */
export type Author = string;

/** What a save can change. The note is Claude's message to me, and is never published. */
export type Changes = Partial<Fields> & { note?: string };

export interface Post extends Fields {
  id: string;
  note: string;
  editedBy: Author;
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

/** Notes when a picture was added, because it may not be in a saved post yet. */
export const storeImage = (blobs: Blobs, name: string, bytes: ArrayBuffer) =>
  blobs.set(`images/${name}`, bytes, { metadata: { addedAt: Date.now() } });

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

/** Long enough that a stretch of typing becomes one earlier copy, not hundreds. */
const HISTORY_GAP = 10 * 60 * 1000;
const HISTORY_KEPT = 30;

/** How long a new picture may wait for the post it's for to be saved. */
const NEW_IMAGE = 10 * 60 * 1000;

/** The private half. Callers must check who's asking first. */
export function openStudio(context: Pick<Context, "deploy">, author: Author) {
  const blobs = openBlobs(context);
  const blog = openBlog(context);
  const trash = openTrash(blobs, "drafts/");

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

  /** Earlier copies, newest first. The time and author are in the key, so this reads no copies. */
  async function history(id: string) {
    const prefix = `history/${id}/`;
    const { blobs: entries } = await blobs.list({ prefix });
    return entries
      .map(({ key }) => {
        const [at, editedBy] = key.slice(prefix.length).split("_");
        return { key, at, editedBy: decodeURIComponent(editedBy) };
      })
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  async function readCopy(id: string, at: string): Promise<Post> {
    const copy = (await history(id)).find((entry) => entry.at === at);
    const post: Post | null | undefined = copy && (await blobs.get(copy.key, { type: "json" }));
    if (!post) throw new PostError("That earlier copy is gone.");
    return post;
  }

  /** Keeps a copy when someone else takes over, or when the last copy is getting old. */
  async function keepCopy(post: Post, always = false) {
    if (!post.title && !post.body) return;
    const copies = await history(post.id);
    const age = Date.now() - Date.parse(copies[0]?.at ?? post.createdAt);
    if (!always && post.editedBy === author && age < HISTORY_GAP) return;

    await blobs.setJSON(`history/${post.id}/${post.updatedAt}_${nameInKey(post.editedBy)}`, post);
    await Promise.all(copies.slice(HISTORY_KEPT - 1).map(({ key }) => blobs.delete(key)));
  }

  async function update(id: string, version: string, changes: Changes, alwaysKeep = false) {
    const { post } = await get(id);
    if (post.live && changes.slug !== undefined && changes.slug !== post.live.slug) {
      throw new PostError("The address can't change while the post is published.");
    }
    const updatedAt = new Date().toISOString();
    const saved = await write({ ...post, ...changes, editedBy: author, updatedAt }, version);
    // Only once the save has worked, so a refused one leaves nothing behind.
    await keepCopy(post, alwaysKeep);
    return saved;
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
    await refreshCache(CACHE_TAG);
  }

  /**
   * Pictures that no post uses. Earlier copies, deleted drafts and published posts count too,
   * because each of those can come back or is on the site now.
   */
  async function unusedImages() {
    const { blobs: entries } = await blobs.list({ prefix: "images/" });
    const names = entries.map(({ key }) => key.slice("images/".length));
    const prefixes = ["drafts/", "history/", "deleted/", "published/"];
    const posts = await Promise.all(prefixes.map((prefix) => readAll<Post>(blobs, prefix)));
    const used = new Set(posts.flat().flatMap((post) => imagesIn(JSON.stringify(post))));
    return names.filter((name) => !used.has(name));
  }

  return {
    get,
    unusedImages,

    /** Deletes a picture for good, if nothing uses it. */
    async deleteImage(name: string) {
      const found = await blobs.getMetadata(`images/${name}`);
      if (!found) throw new PostError("There's no image at that address.");
      if (Date.now() - Number(found.metadata.addedAt ?? 0) < NEW_IMAGE) {
        throw new PostError(
          "That image was added in the last 10 minutes, so it may be for a post that isn't saved yet.",
        );
      }
      if (!(await unusedImages()).includes(name)) {
        throw new PostError(
          "A post, an earlier copy or a deleted draft still uses that image, so it's kept.",
        );
      }
      await blobs.delete(`images/${name}`);
    },

    /** Most recently edited first. */
    async list() {
      const posts = await readAll<Post>(blobs, "drafts/");
      return posts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async create(fields: Changes = {}): Promise<Versioned> {
      const now = new Date().toISOString();
      const post: Post = {
        id: randomUUID(),
        title: "",
        slug: "",
        description: "",
        body: "",
        note: "",
        ...fields,
        editedBy: author,
        createdAt: now,
        updatedAt: now,
        live: null,
      };
      await blobs.setJSON(`drafts/${post.id}`, post, { onlyIfNew: true });
      return get(post.id);
    },

    update,
    history,
    readCopy,

    /** Brings an earlier copy back. What it replaces is kept too. */
    async restore(id: string, version: string, at: string) {
      const { title, slug, description, body } = await readCopy(id, at);
      const current = (await get(id)).post;
      const address = current.live ? {} : { slug };
      return update(id, version, { title, description, body, ...address }, true);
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
      await trash.moveIn(`drafts/${id}`);
    },

    listDeleted: () => trash.list<Post>(),
    putBack: trash.putBack,

    /** Deletes old drafts for good, along with their earlier copies. */
    async emptyTrash() {
      for (const key of await trash.empty()) {
        const id = key.slice("drafts/".length);
        for (const copy of await history(id)) await blobs.delete(copy.key);
      }
    },
  };
}

/** A name that can't be mistaken for the parts of a key around it. */
const nameInKey = (name: string) => encodeURIComponent(name).replaceAll("_", "%5F");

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
