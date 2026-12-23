/** Every post, for AI agents and other programs. */
import type { APIContext } from "astro";
import { cachePage, listPosts } from "../../lib/posts";

export const prerender = false;

export async function GET({ url: { origin }, locals }: APIContext) {
  const posts = await listPosts(locals.netlify.context);
  const response = Response.json(
    posts.map(({ title, description, url, publishedAt, updatedAt }) => {
      const post = url.split("/")[2];
      return {
        post,
        title,
        description,
        publishedAt,
        updatedAt: updatedAt ?? publishedAt,
        url: new URL(url, origin),
        markdown: new URL(`/blog/${post}.md`, origin),
      };
    }),
    { headers: { "Access-Control-Allow-Origin": "*" } },
  );
  cachePage(response.headers);
  return response;
}
