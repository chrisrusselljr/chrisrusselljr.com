/**
 * Short videos for posts. Netlify takes at most 4.5 MB in one request, so a video arrives in parts,
 * and it's kept in parts too, so that jumping ahead doesn't read all of it.
 *
 *   uploads/<upload>/<part>    parts that are still arriving, for a day at most
 *   images/<name>.mp4          { size }, beside the pictures so that it's published like one
 *   images/<name>.webp         its poster
 *   videos/<name>.mp4/<part>   the video itself. Only netlify/functions/media.mts opens it, once it
 *                              has found the entry above
 */
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { DAY } from "../days.ts";
import { Fixable } from "../fixable.ts";
import { isImageName, newImageName, posterOf } from "./images.ts";
import { prepareVideo } from "./mp4.ts";
import { openBlobs, storeImage } from "./posts.ts";
import { shrink } from "./save-image.ts";

export const PART_BYTES = 4_000_000;
export const MAX_VIDEO_BYTES = 20_000_000;
export const MAX_PARTS = MAX_VIDEO_BYTES / PART_BYTES;
export const VideoPart = z.coerce.number().int().min(0).max(99);

type Blobs = ReturnType<typeof openBlobs>;

const tooLarge = () => new Fixable("That video is over 20 MB. Make it shorter or smaller.");

/** Keeps one part of a video. An empty one clears what an earlier try left there. */
export async function storePart(blobs: Blobs, upload: string, part: number, bytes: ArrayBuffer) {
  const key = `uploads/${upload}/${part}`;
  if (part >= MAX_PARTS && bytes.byteLength) throw tooLarge();
  if (bytes.byteLength > PART_BYTES) throw new Fixable("Each part can be 4,000,000 bytes at most.");
  if (!bytes.byteLength) await blobs.delete(key);
  else await blobs.set(key, bytes, { metadata: { addedAt: Date.now() } });
}

/** Puts an upload's parts together. */
export async function readUpload(blobs: Blobs, upload: string) {
  const parts: Buffer[] = [];
  for (let part = 0; part < MAX_PARTS; part++) {
    const bytes = await blobs.get(`uploads/${upload}/${part}`, { type: "arrayBuffer" });
    if (!bytes) break;
    parts.push(Buffer.from(bytes));
  }
  if (!parts.length) throw new Fixable("No video has been uploaded with that link yet.");
  if (parts.slice(0, -1).some((part) => part.length !== PART_BYTES)) {
    throw new Fixable("Part of that video is missing. Upload all of it again.");
  }
  return Buffer.concat(parts);
}

export async function clearUpload(blobs: Blobs, upload: string) {
  const { blobs: parts } = await blobs.list({ prefix: `uploads/${upload}/` });
  await Promise.all(parts.map(({ key }) => blobs.delete(key)));
}

/** Deletes uploads that nobody finished. */
export async function clearOldUploads(context: Pick<Context, "deploy">) {
  const blobs = openBlobs(context);
  const { blobs: parts } = await blobs.list({ prefix: "uploads/" });
  for (const { key } of parts) {
    const found = await blobs.getMetadata(key);
    if (Number(found?.metadata.addedAt ?? 0) < Date.now() - DAY) await blobs.delete(key);
  }
}

/** A picture that's on this site already, for a poster. */
export async function readPoster(blobs: Blobs, address: string) {
  const name = address.split("/").pop()!;
  const bytes = isImageName(name) && (await blobs.get(`images/${name}`, { type: "arrayBuffer" }));
  if (!bytes) throw new Fixable("There's no picture at the poster's address. Use add_image first.");
  return Buffer.from(bytes);
}

/** Returns the video's address on this site. */
export async function saveVideo(video: Buffer, poster: Buffer, context: Context) {
  if (video.length > MAX_VIDEO_BYTES) throw tooLarge();
  const { width, height } = prepareVideo(video);
  const picture = await shrink(poster).catch(() => null);
  if (!picture) throw new Fixable("That poster couldn't be read. Use a JPEG, PNG or WebP picture.");

  const blobs = openBlobs(context);
  const name = newImageName(width, height, "mp4");
  for (let part = 0; part * PART_BYTES < video.length; part++) {
    const bytes = video.subarray(part * PART_BYTES, (part + 1) * PART_BYTES);
    await blobs.set(`videos/${name}/${part}`, new Uint8Array(bytes).buffer);
  }
  await storeImage(blobs, posterOf(name), new Uint8Array(picture.data).buffer);
  // Last, because the video counts as here once this is.
  await storeImage(blobs, name, JSON.stringify({ size: video.length }));
  return `/media/${name}`;
}

/**
 * Sends a video, or the part of it that the browser asked for. Safari plays nothing without that, and
 * others need it to jump ahead. A browser that wants everything from some point on gets the rest of
 * that part, and asks again, so nobody downloads what they don't watch.
 */
export function sendVideo(
  blobs: Blobs,
  name: string,
  size: number,
  request: Request,
  headers: Record<string, string>,
) {
  const all = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", ...headers };
  const asked = request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (!asked || (!asked[1] && !asked[2])) {
    const whole = { ...all, "Content-Length": String(size) };
    return new Response(readRange(blobs, name, 0, size - 1), { headers: whole });
  }

  const [, from, to] = asked;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const restOfPart = (Math.floor(start / PART_BYTES) + 1) * PART_BYTES - 1;
  const end = Math.min(size - 1, from ? (to ? Number(to) : restOfPart) : size - 1);
  if (start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  return new Response(readRange(blobs, name, start, end), {
    status: 206,
    headers: {
      ...all,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${size}`,
    },
  });
}

/** Reads each part only once it's needed. Both ends are included. */
function readRange(blobs: Blobs, name: string, start: number, end: number) {
  let at = start;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = Math.floor(at / PART_BYTES);
      const bytes = await blobs.get(`videos/${name}/${part}`, { type: "arrayBuffer" });
      if (!bytes) throw new Error(`Part ${part} of ${name} is missing.`);
      const offset = part * PART_BYTES;
      controller.enqueue(new Uint8Array(bytes).subarray(at - offset, end - offset + 1));
      at = offset + PART_BYTES;
      if (at > end) controller.close();
    },
  });
}
