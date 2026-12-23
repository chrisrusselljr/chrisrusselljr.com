/**
 * Where posts are kept, in Netlify Blobs.
 *
 *   drafts/<id>             the working copy, which only the studio and connected apps read
 *   history/<id>/<time>_<author>    earlier copies of the draft
 *   deleted/...             drafts deleted in the last 30 days. lib/storage/trash.ts explains it
 *   published/<slug>        a snapshot taken when I publish, which the public pages read
 *   replaced/<id>           what the last publish replaced, so that I can undo it
 *   moved/<slug>            { id, to }: where a published post went from an earlier address
 *   images/<name>           every upload
 *   published-images/<name> the uploads that a published post uses
 *   uploads/, videos/       videos, in parts. videos.ts explains them
 *   connections/<id>        the apps that can get in. lib/accounts/connections.ts explains them
 *
 * Public pages only ever open the "published" half, so a draft can't leak through them.
 */
import { randomUUID } from "node:crypto";
import type { Context } from "@netlify/functions";
import { OWNER } from "../../../src/config.ts";
import { FILE_POSTS } from "../../../src/file-posts.ts";
import { PROJECTS } from "../../../src/projects.ts";
import { Fixable } from "../fixable.ts";
import { refreshCache } from "../http/cache.ts";
import { openLaunches } from "../launches/launches.ts";
import { openStore, type Site, type Store } from "../storage/store.ts";
import { openTrash } from "../storage/trash.ts";
import { type Fields, findBlockers } from "./check.ts";
import { imagesIn, isVideoName, posterOf } from "./images.ts";

export const CACHE_TAG = "blog";

/** Pictures and videos that a project's page shows, whether or not a post does. */
const onProjects = imagesIn(JSON.stringify(PROJECTS));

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
  /** When I approved it as it is now, which lets an app publish it. Any edit takes that away. */
  approvedAt?: string | null;
  /** Every address it's been published at, first to last. Posts from before this was kept have none. */
  addresses?: string[];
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
  /** The first address it had. Its replies and its place in RSS go by this, so it never changes. */
  firstSlug?: string;
}

/** How things were just before a publish. */
interface Replaced {
  /** When that publish was, so that this can't undo any other. */
  at: string;
  /** What readers saw, or null if the post wasn't on the site. */
  copy: PublishedPost | null;
  live: Post["live"];
  addresses: string[];
}

interface Moved {
  id: string;
  to: string;
}

/** Every post's title, by the address that its replies are kept under. */
export function titlesOf(posts: PublishedPost[]) {
  const titles = new Map(Object.entries(FILE_POSTS));
  for (const { slug, firstSlug, title } of posts) titles.set(firstSlug ?? slug, title);
  return titles;
}

/** Previews get their own store, so testing never touches the live blog. */
export const openBlobs = (context: Site) => openStore(context, "blog");

/** Notes when a picture was added, because it may not be in a saved post yet. */
export const storeImage = (blobs: Store, name: string, bytes: ArrayBuffer | string) =>
  blobs.set(`images/${name}`, bytes, { metadata: { addedAt: Date.now() } });

/** The public half: published posts only. */
export function openBlog(context: Pick<Context, "deploy">) {
  const blobs = openBlobs(context);
  return {
    get: (slug: string): Promise<PublishedPost | null> =>
      blobs.get(`published/${slug}`, { type: "json" }),

    /** The end of the address that a post has now, if it used to be at this one. */
    async movedTo(slug: string): Promise<string | null> {
      const moved: Moved | null = await blobs.get(`moved/${slug}`, { type: "json" });
      return moved && moved.to;
    },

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
    if (!entry?.etag) throw new Fixable("That post doesn't exist.");
    return { post: entry.data, version: entry.etag };
  }

  /** Writes only if nobody else has saved since this version was read. */
  async function write(post: Post, version: string): Promise<Versioned> {
    const { modified, etag } = await blobs.setJSON(`drafts/${post.id}`, post, {
      onlyIfMatch: version,
    });
    if (!modified || !etag) {
      throw new Fixable("This post was changed somewhere else. Reload it before saving.");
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
    if (!post) throw new Fixable("That earlier copy is gone.");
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
    const updatedAt = new Date().toISOString();
    // Putting away Claude's note is the only change that leaves the post as I approved it.
    const isOnlyNote = Object.keys(changes).length === 1 && changes.note === "";
    const approvedAt = isOnlyNote ? post.approvedAt : null;
    const saved = await write(
      { ...post, ...changes, editedBy: author, updatedAt, approvedAt },
      version,
    );
    // Only once the save has worked, so a refused one leaves nothing behind.
    await keepCopy(post, alwaysKeep);
    return saved;
  }

  /** The id of the post that an address belongs to: the one that's there, or that moved from there. */
  async function ownerOf(slug: string) {
    const there = await blog.get(slug);
    if (there) return there.id;
    const moved: Moved | null = await blobs.get(`moved/${slug}`, { type: "json" });
    return moved?.id;
  }

  /** The addresses a post has had, without any that another post has taken since. */
  async function addressesOf({ id, live, addresses }: Post) {
    const had = addresses ?? (live ? [live.slug] : []);
    const owners = await Promise.all(had.map(ownerOf));
    return had.filter((_, index) => [id, undefined].includes(owners[index]));
  }

  /** Puts a copy where readers find it, and leads the post's other addresses there. */
  async function putOnSite(copy: PublishedPost, addresses: string[]) {
    await blobs.setJSON(`published/${copy.slug}`, copy);
    await blobs.delete(`moved/${copy.slug}`); // it may be back at an address it had before
    for (const old of addresses.filter((address) => address !== copy.slug)) {
      const moved: Moved = { id: copy.id, to: copy.slug };
      await blobs.setJSON(`moved/${old}`, moved);
      await blobs.delete(`published/${old}`);
    }
  }

  async function takeOffSite(addresses: string[]) {
    for (const address of addresses) {
      await blobs.delete(`published/${address}`);
      await blobs.delete(`moved/${address}`);
    }
  }

  /** What readers see now, or null while the post is only a draft. */
  const readLive = async ({ live }: Post) => live && (await blog.get(live.slug));

  /** Makes the public images match what published posts use, then refreshes the site. */
  async function refreshSite() {
    const wanted = new Set([
      ...onProjects,
      ...(await blog.list()).flatMap((post) => imagesIn(post.body)),
    ]);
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
   * Pictures that no post or launch uses. Earlier copies, deleted drafts and published posts count too,
   * because each of those can come back or is on the site now. So does what a publish replaced, for
   * as long as it can be undone. A video stands for its poster too, and
   * a post that only shows the poster still needs both.
   */
  async function unusedImages() {
    const { blobs: entries } = await blobs.list({ prefix: "images/" });
    const names = entries.map(({ key }) => key.slice("images/".length));
    const prefixes = ["drafts/", "history/", "deleted/", "published/", "replaced/"];
    const posts = await Promise.all(prefixes.map((prefix) => readAll<Post>(blobs, prefix)));
    const used = new Set([
      ...onProjects,
      ...posts.flat().flatMap((post) => imagesIn(JSON.stringify(post))),
      ...imagesIn(JSON.stringify(await openLaunches(context).list())),
    ]);
    const videos = names.filter(isVideoName);
    const posters = new Set(videos.map(posterOf));
    return names.filter(
      (name) => !used.has(name) && !used.has(posterOf(name)) && !posters.has(name),
    );
  }

  return {
    get,
    readLive,
    unusedImages,

    /** Deletes a picture for good, if nothing uses it. */
    async deleteImage(name: string) {
      const found = await blobs.getMetadata(`images/${name}`);
      if (!found) throw new Fixable("There's no image at that address.");
      if (Date.now() - Number(found.metadata.addedAt ?? 0) < NEW_IMAGE) {
        throw new Fixable(
          "That image was added in the last 10 minutes, so it may be for a post that isn't saved yet.",
        );
      }
      if (!(await unusedImages()).includes(name)) {
        throw new Fixable(
          "A post, a launch, an earlier copy or a deleted draft still uses that image, so it's kept.",
        );
      }
      await blobs.delete(`images/${name}`);
      if (!isVideoName(name)) return;
      await blobs.delete(`images/${posterOf(name)}`);
      const { blobs: parts } = await blobs.list({ prefix: `videos/${name}/` });
      await Promise.all(parts.map(({ key }) => blobs.delete(key)));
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

    /** Lets an app publish the post as it is now. The caller must check that it's me. */
    async approve(id: string, version: string) {
      const { post } = await get(id);
      const [blocker] = findBlockers(post);
      if (blocker) throw new Fixable(blocker);
      return write({ ...post, approvedAt: new Date().toISOString() }, version);
    },

    /**
     * Brings an earlier copy back. What it replaces is kept too. A published post stays where it is,
     * because an old copy can have an old address.
     */
    async restore(id: string, version: string, at: string) {
      const { title, slug, description, body } = await readCopy(id, at);
      const current = (await get(id)).post;
      const address = current.live?.slug ?? slug;
      return update(id, version, { title, description, body, slug: address }, true);
    },

    /**
     * Puts the current draft on the site, replacing any earlier published copy. If its address
     * changed, the earlier ones lead to it from then on.
     */
    async publish(id: string, version: string, needsApproval = false) {
      const { post } = await get(id);
      if (needsApproval && !post.approvedAt) {
        throw new Fixable(
          `${OWNER} hasn't approved this version. Ask ${OWNER} to open the draft's editUrl and press ` +
            "“Publish now”, or to choose “Approve for Claude to publish later” in the menu there. " +
            "Once it's approved, read the post again, because approving it gives it a new version. " +
            "Any edit takes the approval away.",
        );
      }
      const [blocker] = findBlockers(post);
      if (blocker) throw new Fixable(blocker);

      const owner = await ownerOf(post.slug);
      if (owner && owner !== id) throw new Fixable("Another post already has that address.");
      const before = await addressesOf(post);
      const addresses = [...new Set([...before, post.slug])];
      const replaced = await readLive(post);

      const at = new Date().toISOString();
      const firstAt = post.live?.firstAt ?? at;
      // Saving the draft first proves that this is still the version that was reviewed.
      const live = { slug: post.slug, firstAt, at };
      const saved = await write({ ...post, live, addresses }, version);
      const undo: Replaced = { at, copy: replaced, live: post.live, addresses: before };
      await blobs.setJSON(`replaced/${id}`, undo);
      const { title, slug, description, body } = post;
      const copy: PublishedPost = {
        id,
        title,
        slug,
        description,
        body,
        publishedAt: firstAt,
        updatedAt: at,
        firstSlug: addresses[0],
      };
      await putOnSite(copy, addresses);
      await refreshSite();
      return saved;
    },

    /**
     * Undoes the publish that made this version: readers get back what they had, or the post leaves
     * the site if it was new. The draft keeps its text. The approval goes, or an app could put
     * straight back what I just took down.
     */
    async undoPublish(id: string, version: string) {
      const { post } = await get(id);
      const replaced: Replaced | null = await blobs.get(`replaced/${id}`, { type: "json" });
      if (
        !post.live ||
        replaced?.at !== post.live.at ||
        Boolean(replaced.live) !== Boolean(replaced.copy)
      )
        throw new Fixable("That can't be undone any more.");
      const { copy, live, addresses } = replaced;
      const current = await addressesOf(post);
      const saved = await write({ ...post, live, addresses, approvedAt: null }, version);
      await takeOffSite(current.filter((address) => !copy || !addresses.includes(address)));
      if (copy) await putOnSite(copy, addresses);
      await blobs.delete(`replaced/${id}`);
      await refreshSite();
      return saved;
    },

    /** Takes a post off the site and keeps the draft. */
    async unpublish(id: string, version: string) {
      const { post } = await get(id);
      if (!post.live) throw new Fixable("That post isn't published.");
      const addresses = await addressesOf(post);
      const saved = await write({ ...post, live: null, approvedAt: null, addresses }, version);
      // All of them, in case an earlier move stopped halfway and left a copy behind.
      await takeOffSite(addresses);
      await refreshSite();
      return saved;
    },

    async remove(id: string) {
      const { post, version } = await get(id);
      if (post.live) throw new Fixable("Unpublish the post before deleting it.");
      // An app could bring it back, and I didn't approve that.
      if (post.approvedAt) await write({ ...post, approvedAt: null }, version);
      await trash.moveIn(`drafts/${id}`);
    },

    listDeleted: () => trash.list<Post>(),
    putBack: trash.putBack,

    /** Deletes old drafts for good, along with their earlier copies. */
    async emptyTrash() {
      for (const key of await trash.empty()) {
        const id = key.slice("drafts/".length);
        for (const copy of await history(id)) await blobs.delete(copy.key);
        await blobs.delete(`replaced/${id}`);
      }
    },
  };
}

/** A name that can't be mistaken for the parts of a key around it. */
const nameInKey = (name: string) => encodeURIComponent(name).replaceAll("_", "%5F");

async function readAll<T>(blobs: Store, prefix: string): Promise<T[]> {
  const { blobs: entries } = await blobs.list({ prefix });
  const items = await Promise.all(
    entries.map(({ key }): Promise<T | null> => blobs.get(key, { type: "json" })),
  );
  return items.filter((item) => item !== null);
}
