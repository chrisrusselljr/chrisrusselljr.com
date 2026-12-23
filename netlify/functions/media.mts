/**
 * Images for posts.
 *
 *   GET  /media/:name          an image. Until a post that uses it is published, only people who can
 *                              sign in and their apps see it, or whoever has a preview link to a
 *                              draft that uses it (?pass=)
 *   POST /api/studio/images    upload one, as raw bytes with ?width= and ?height=
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { mayRead, openConnections } from "../lib/accounts/connections.ts";
import {
  detectExtension,
  imagesIn,
  imageType,
  isImageName,
  MAX_BYTES,
  newImageName,
} from "../lib/posts/images.ts";
import { CACHE_TAG, openBlobs, openStudio, storeImage } from "../lib/posts/posts.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { signedInOnly } from "../lib/accounts/studio.ts";

export const config: Config = { path: ["/media/:name", "/api/studio/images"] };

export default async function media(request: Request, context: Context): Promise<Response> {
  if (new URL(request.url).pathname === "/api/studio/images") return upload(request, context);
  if (request.method !== "GET") return fail(405, "Not allowed.");
  return serve(request, context);
}

async function serve(request: Request, context: Context) {
  const { name } = context.params;
  if (!isImageName(name ?? "")) return fail(404, "Not found.");

  const blobs = openBlobs(context);
  const published = await blobs.get(`published-images/${name}`, { type: "arrayBuffer" });
  if (published) {
    return image(name, published, {
      "Cache-Control": "public, max-age=86400",
      "Netlify-CDN-Cache-Control": "public, max-age=31536000",
      "Netlify-Cache-Tag": CACHE_TAG,
    });
  }

  const draft =
    (await maySeeDraft(name, request, context)) &&
    (await blobs.get(`images/${name}`, { type: "arrayBuffer" }));
  return draft
    ? image(name, draft, { "Cache-Control": "private, max-age=3600" })
    : fail(404, "Not found.");
}

async function maySeeDraft(name: string, request: Request, context: Context) {
  if (await mayRead(request, context)) return true;
  const given = new URL(request.url).searchParams.get("pass");
  const pass = await openConnections(context).checkPass("preview", given);
  if (!pass?.post) return false;
  const found = await openStudio(context, "")
    .get(pass.post)
    .catch(() => null);
  return found !== null && imagesIn(found.post.body).includes(name);
}

function image(name: string, bytes: ArrayBuffer, headers: Record<string, string>) {
  return new Response(bytes, { headers: { "Content-Type": imageType(name), ...headers } });
}

const upload = signedInOnly(async (request, context) => {
  if (request.method !== "POST") return fail(405, "Not allowed.");

  const side = z.coerce.number().int().min(1).max(20_000);
  const { searchParams } = new URL(request.url);
  const width = side.parse(searchParams.get("width"));
  const height = side.parse(searchParams.get("height"));

  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) return fail(413, "That image is over 4 MB.");
  const extension = detectExtension(new Uint8Array(bytes));
  if (!extension) return fail(415, "Use a JPEG, PNG, WebP or GIF image.");

  const name = newImageName(width, height, extension);
  await storeImage(openBlobs(context), name, bytes);
  return reply({ url: `/media/${name}` }, 201);
});
