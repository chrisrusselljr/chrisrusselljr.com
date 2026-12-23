/**
 * Keeps an image that an app sends, on this site. The studio prepares pictures in the browser before
 * it uploads them. An app can't, so this does the same: it makes them smaller, and drops hidden
 * details such as where a photo was taken. A picture that moves keeps moving.
 */
import type { Context } from "@netlify/functions";
import { Fixable } from "../fixable.ts";
import { detectExtension, isAnimated, MAX_BYTES, newImageName, pngChunks } from "./images.ts";
import { openBlobs, storeImage } from "./posts.ts";

const MAX_SIDE = 2000;
/** A small file can unpack into a huge picture and use up the function's memory. */
const MAX_PIXELS = 50_000_000;
/** What a PNG can say about itself besides the picture. */
const HIDDEN_DETAILS = ["eXIf", "tEXt", "zTXt", "iTXt", "tIME"];

interface Prepared {
  width: number;
  height: number;
  extension: string;
  data: Uint8Array;
}

/** Returns the image's address on this site, and whether it moves. */
export async function saveImage(bytes: Buffer, context: Context) {
  const extension = detectExtension(bytes);
  if (!extension) {
    throw new Fixable("That isn't a JPEG, PNG, WebP or GIF image. Convert an SVG to PNG first.");
  }
  const animated = isAnimated(bytes);
  // These two are kept as they are, so they have to be small enough to send already.
  const isKept = extension === "gif" || (extension === "png" && animated);
  if (isKept && bytes.length > MAX_BYTES) throw tooLarge(extension);

  const work = isKept ? keep(bytes, extension) : animated ? shrinkMoving(bytes) : shrink(bytes);
  const image = await work.catch(() => null);
  if (!image) {
    throw new Fixable(
      animated
        ? "That animation couldn't be read. It may be damaged, or have too many or too large " +
            "frames. Make it smaller, or send it as an MP4 video."
        : "That image couldn't be read. It may be damaged or too large.",
    );
  }
  if (animated && image.data.length > MAX_BYTES) throw tooLarge(extension);

  const name = newImageName(image.width, image.height, image.extension);
  await storeImage(openBlobs(context), name, new Uint8Array(image.data).buffer);
  return { url: `/media/${name}`, animated };
}

const tooLarge = (extension: string) =>
  new Fixable(
    extension === "gif"
      ? "That GIF is over 4 MB."
      : "That animation is over 4 MB. Make it smaller, or send it as an MP4 video.",
  );

/** The Markdown that shows an image. Square brackets and quotes would end its parts early. */
export function imageMarkdown(url: string, alt: string, caption = "") {
  const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
  const title = oneLine(caption).replace(/["\\]/g, "\\$&");
  return `![${oneLine(alt).replace(/[[\]\\]/g, "")}](${url}${title && ` "${title}"`})`;
}

/** Opens a picture. The library is loaded only when it's needed, because it's large. */
async function open(bytes: Buffer, animated = false) {
  const { default: sharp } = await import("sharp");
  return sharp(bytes, { limitInputPixels: MAX_PIXELS, animated });
}

const SMALLER = {
  width: MAX_SIDE,
  height: MAX_SIDE,
  fit: "inside",
  withoutEnlargement: true,
} as const;

/** Makes a picture smaller, as a still. */
export async function shrink(bytes: Buffer): Promise<Prepared> {
  const { data, info } = await (
    await open(bytes)
  )
    .rotate() // the way up that the camera noted, which is about to be dropped
    .resize(SMALLER)
    .webp({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, extension: "webp", data };
}

/** Makes every frame of an animated WebP smaller, and keeps their timing. */
async function shrinkMoving(bytes: Buffer): Promise<Prepared> {
  const { data, info } = await (
    await open(bytes, true)
  )
    .resize(SMALLER)
    .webp({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  // Its height is that of all the frames together.
  return { width: info.width, height: info.pageHeight!, extension: "webp", data };
}

/** Nothing here can write an animated PNG, so its hidden details are cut out of the file itself. */
async function keep(bytes: Buffer, extension: "gif" | "png"): Promise<Prepared> {
  const { width, height } = await (await open(bytes)).metadata();
  if (extension === "gif") return { width, height, extension, data: bytes };
  const chunks = [...pngChunks(bytes)].filter(({ type }) => !HIDDEN_DETAILS.includes(type));
  const parts = chunks.map(({ start, end }) => bytes.subarray(start, end));
  return { width, height, extension, data: Buffer.concat([bytes.subarray(0, 8), ...parts]) };
}
