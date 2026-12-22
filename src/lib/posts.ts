/** Every public post: the older ones kept as files, and the ones published from the studio. */
import type { Context } from "@netlify/functions";
import type { MarkdownInstance } from "astro";
import { CACHE_TAG, openBlog } from "../../netlify/lib/posts.ts";

export interface PostSummary {
  title: string;
  description: string;
  url: string;
  publishedAt: Date;
  updatedAt?: Date;
}

export interface Frontmatter {
  title: string;
  description: string;
  pubDate: string;
  updatedDate?: string;
}

/** Loaded only when asked for, because each of these files loads this one through its layout. */
const files = import.meta.glob<MarkdownInstance<Frontmatter>>("../pages/blog/*.md");

/** The posts kept as files, which are the only ones known when the site is built. */
async function olderPosts(): Promise<PostSummary[]> {
  const posts = await Promise.all(Object.values(files).map((load) => load()));
  return posts.map(({ frontmatter, url }) => ({
    title: frontmatter.title,
    description: frontmatter.description,
    url: `${url}/`,
    publishedAt: new Date(frontmatter.pubDate),
    updatedAt: frontmatter.updatedDate ? new Date(frontmatter.updatedDate) : undefined,
  }));
}

/** Newest first. If storage is down, the older posts still show and so does the page. */
export async function listPosts(context: Context): Promise<PostSummary[]> {
  const stored = await openBlog(context)
    .list()
    .catch((error: Error) => {
      console.error("Couldn't read published posts:", error.message);
      return [];
    });
  const published = stored.map((post) => ({
    title: post.title,
    description: post.description,
    url: `/blog/${post.slug}/`,
    publishedAt: new Date(post.publishedAt),
    updatedAt: new Date(post.updatedAt),
  }));
  return newestFirst([...published, ...(await olderPosts())]);
}

const newestFirst = (posts: PostSummary[]) =>
  posts.toSorted((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());

/** Two other posts to read after the one at `path`. Pages built ahead of time have no context. */
export async function readNext(path: string, context?: Context) {
  const posts = context ? await listPosts(context) : newestFirst(await olderPosts());
  return posts.filter(({ url }) => url !== path).slice(0, 2);
}

/** One post with its text in Markdown, or null if there's no such post. */
export async function readPost(context: Context, slug: string) {
  const post = (await listPosts(context)).find(({ url }) => url === `/blog/${slug}/`);
  if (!post) return null;
  const file = await files[`../pages/blog/${slug}.md`]?.();
  const body = file ? file.rawContent() : (await openBlog(context).get(slug))?.body;
  return body === undefined ? null : { ...post, body: body.trim() };
}

/**
 * Lets Netlify answer from its cache, so readers rarely wait for a function to run.
 * Publishing clears the cache. The five minutes are only a fallback for when that fails.
 */
export function cachePage(headers: Headers) {
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  headers.set("Netlify-CDN-Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
  headers.set("Netlify-Cache-Tag", CACHE_TAG);
}
