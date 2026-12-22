/** The picture for a post's link preview. It's redrawn when the post changes. */
import type { APIContext } from "astro";
import { drawCard } from "../../../lib/card";
import { cachePage, listPosts } from "../../../lib/posts";

export const prerender = false;

export async function GET({ params, locals }: APIContext) {
  const posts = await listPosts(locals.netlify.context);
  const post = posts.find(({ url }) => url === `/blog/${params.slug}/`);
  if (!post) return new Response("Not found", { status: 404 });

  const png = await drawCard(post.title);
  const response = new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } });
  cachePage(response.headers);
  return response;
}
