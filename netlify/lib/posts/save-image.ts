/**
 * Keeps an image that an app sends, on this site. The studio prepares pictures in the browser before
 * it uploads them. An app can't, so this does the same: it makes them smaller, and drops hidden
 * details such as where a photo was taken.
 */
import type { Context } from "@netlify/functions";
import { detectExtension, newImageName } from "./images.ts";
import { openBlobs, PostError, storeImage } from "./posts.ts";

const MAX_SIDE = 2000;
/** A small file can unpack into a huge picture and use up the function's memory. */
const MAX_PIXELS = 50_000_000;
/** A GIF is kept as it is, so it still has to be small enough to send. */
const MAX_GIF_BYTES = 4_000_000;

/** Returns the image's address on this site. */
export async function saveImage(bytes: Buffer, context: Context) {
  const extension = detectExtension(bytes);
  if (!extension) {
    throw new PostError("That isn't a JPEG, PNG, WebP or GIF image. Convert an SVG to PNG first.");
  }
  const isGif = extension === "gif";
  if (isGif && bytes.length > MAX_GIF_BYTES) throw new PostError("That GIF is over 4 MB.");
  const image = await prepare(bytes, isGif).catch(() => null);
  if (!image) throw new PostError("That image couldn't be read. It may be damaged or too large.");

  const { width, height, data } = image;
  const name = newImageName(width, height, isGif ? "gif" : "webp");
  await storeImage(openBlobs(context), name, new Uint8Array(data).buffer);
  return `/media/${name}`;
}

/** The Markdown that shows an image. Square brackets and quotes would end its parts early. */
export function imageMarkdown(url: string, alt: string, caption = "") {
  const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
  const title = oneLine(caption).replace(/["\\]/g, "\\$&");
  return `![${oneLine(alt).replace(/[[\]\\]/g, "")}](${url}${title && ` "${title}"`})`;
}

async function prepare(bytes: Buffer, isGif: boolean) {
  // Loaded only when it's needed, because it's large.
  const { default: sharp } = await import("sharp");
  const image = sharp(bytes, { limitInputPixels: MAX_PIXELS });
  if (isGif) {
    const { width, height } = await image.metadata();
    return { width, height, data: bytes };
  }
  const { data, info } = await image
    .rotate() // the way up that the camera noted, which is about to be dropped
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}
