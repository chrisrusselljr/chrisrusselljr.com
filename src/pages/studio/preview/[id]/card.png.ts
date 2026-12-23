/** The picture for a draft's link preview, before the post is public. */
import type { APIContext } from "astro";
import { drawCard } from "../../../../lib/card";
import { openPreview } from "../../../../lib/preview.ts";

export const prerender = false;

export async function GET(context: APIContext) {
  const { post } = await openPreview(context);
  if (!post) return new Response("Not found", { status: 404 });
  const png = await drawCard(post.title || "Untitled");
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
  });
}
