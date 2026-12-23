/**
 * Images and videos for posts.
 *
 *   GET  /media/:name          an image or a video. Until a post that uses it is published, only
 *                              people who can sign in and their apps see it, or whoever has a
 *                              preview link to a draft that uses it (?pass=)
 *   POST /api/studio/images    upload one, as raw bytes with ?width= and ?height=
 *   POST /api/studio/videos    ?upload=&part= takes a part of a video, counted from 0, under an id
 *                              that the studio makes up. Without a part, it takes the poster and
 *                              puts the video together
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { mayRead, openConnections } from "../lib/accounts/connections.ts";
import {
  detectExtension,
  imagesIn,
  imageType,
  isAnimated,
  isImageName,
  isVideoName,
  MAX_BYTES,
  newImageName,
} from "../lib/posts/images.ts";
import { CACHE_TAG, openBlobs, openStudio, storeImage } from "../lib/posts/posts.ts";
import { saveImage } from "../lib/posts/save-image.ts";
import {
  clearUpload,
  readUpload,
  saveVideo,
  sendVideo,
  storePart,
  VideoPart,
} from "../lib/posts/videos.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { signedInOnly } from "../lib/accounts/studio.ts";

export const config: Config = {
  path: ["/media/:name", "/api/studio/images", "/api/studio/videos"],
};

export default async function media(request: Request, context: Context): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/studio/images") return upload(request, context);
  if (pathname === "/api/studio/videos") return uploadVideo(request, context);
  if (request.method !== "GET") return fail(405, "Not allowed.");
  return serve(request, context);
}

async function serve(request: Request, context: Context) {
  const { name } = context.params;
  const isVideo = isVideoName(name ?? "");
  if (!isVideo && !isImageName(name ?? "")) return fail(404, "Not found.");

  const blobs = openBlobs(context);
  /** For a video, what's kept beside the pictures only says how long it is. */
  const send = (bytes: ArrayBuffer, headers: Record<string, string>) =>
    isVideo
      ? sendVideo(blobs, name, JSON.parse(Buffer.from(bytes).toString()).size, request, {
          ...headers,
          // Netlify doesn't say how its cache treats a part of a file, so it keeps none of these.
          "Netlify-CDN-Cache-Control": "no-store",
        })
      : new Response(bytes, { headers: { "Content-Type": imageType(name), ...headers } });
  const published = await blobs.get(`published-images/${name}`, { type: "arrayBuffer" });
  if (published) {
    return send(published, {
      "Cache-Control": "public, max-age=86400",
      "Netlify-CDN-Cache-Control": "public, max-age=31536000",
      "Netlify-Cache-Tag": CACHE_TAG,
    });
  }

  const draft =
    (await maySeeDraft(name, request, context)) &&
    (await blobs.get(`images/${name}`, { type: "arrayBuffer" }));
  return draft
    ? send(draft, { "Cache-Control": "private, max-age=3600" })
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
  // The browser would keep only one frame of these, so they're sent as they are and prepared here.
  if (extension !== "gif" && isAnimated(new Uint8Array(bytes))) {
    return reply(await saveImage(Buffer.from(bytes), context), 201);
  }

  const name = newImageName(width, height, extension);
  await storeImage(openBlobs(context), name, bytes);
  return reply({ url: `/media/${name}` }, 201);
});

const uploadVideo = signedInOnly(async (request, context) => {
  if (request.method !== "POST") return fail(405, "Not allowed.");
  const { searchParams } = new URL(request.url);
  const id = z.uuid().parse(searchParams.get("upload"));
  const blobs = openBlobs(context);
  const bytes = await request.arrayBuffer();
  if (searchParams.has("part")) {
    const part = VideoPart.parse(searchParams.get("part"));
    await storePart(blobs, id, part, bytes);
    return reply({ part }, 201);
  }
  const url = await saveVideo(await readUpload(blobs, id), Buffer.from(bytes), context);
  await clearUpload(blobs, id);
  return reply({ url }, 201);
});
