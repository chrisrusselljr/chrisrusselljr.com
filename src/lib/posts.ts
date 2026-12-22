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

const files = import.meta.glob<MarkdownInstance<Frontmatter>>("../pages/blog/*.md", {
  eager: true,
});

/** Newest first. If storage is down, the older posts still show and so does the page. */
export async function listPosts(context: Context): Promise<PostSummary[]> {
  const older = Object.values(files).map(({ frontmatter, url }) => ({
    title: frontmatter.title,
    description: frontmatter.description,
    url: `${url}/`,
    publishedAt: new Date(frontmatter.pubDate),
    updatedAt: frontmatter.updatedDate ? new Date(frontmatter.updatedDate) : undefined,
  }));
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
  return [...published, ...older].sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
}

/** One post with its text in Markdown, or null if there's no such post. */
export async function readPost(context: Context, slug: string) {
  const post = (await listPosts(context)).find(({ url }) => url === `/blog/${slug}/`);
  if (!post) return null;
  const file = files[`../pages/blog/${slug}.md`];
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
