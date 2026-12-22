/**
 * Images for posts.
 *
 *   GET  /media/:name          an image. Until a post that uses it is published, only people who can sign in, and their apps, see it
 *   POST /api/studio/images    upload one, as raw bytes with ?width= and ?height=
 */
import { randomUUID } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { mayRead } from "../lib/connections.ts";
import { detectExtension, imageType, isImageName } from "../lib/images.ts";
import { CACHE_TAG, openBlobs } from "../lib/posts.ts";
import { fail, reply } from "../lib/reply.ts";
import { signedInOnly } from "../lib/studio.ts";

// Netlify limits a function's request to 6 MB, and encoding uses up part of that.
const MAX_BYTES = 4_000_000;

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
    (await mayRead(request, context)) &&
    (await blobs.get(`images/${name}`, { type: "arrayBuffer" }));
  return draft
    ? image(name, draft, { "Cache-Control": "private, max-age=3600" })
    : fail(404, "Not found.");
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

  const name = `${randomUUID()}-${width}x${height}.${extension}`;
  await openBlobs(context).set(`images/${name}`, bytes);
  return reply({ url: `/media/${name}` }, 201);
});
