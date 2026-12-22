/**
 * Where Claude sends an image for a draft, with a link from its get_upload_link tool.
 *
 *   POST /mcp/images?pass=    the image, as raw bytes. Returns the Markdown that shows it
 *
 * The studio prepares pictures in the browser before it uploads them. Claude can't, so this does
 * the same: it makes them smaller, and drops hidden details such as where a photo was taken.
 */
import type { Config, Context } from "@netlify/functions";
import sharp from "sharp";
import { openConnections } from "../lib/connections.ts";
import { detectExtension, MAX_BYTES, newImageName } from "../lib/images.ts";
import { openBlobs } from "../lib/posts.ts";
import { fail, reply } from "../lib/reply.ts";

const MAX_SIDE = 2000;
/** A small file can unpack into a huge picture and use up the function's memory. */
const MAX_PIXELS = 50_000_000;

export const config: Config = { path: "/mcp/images" };

export default async function upload(request: Request, context: Context): Promise<Response> {
  if (request.method !== "POST") return fail(405, "Send the image with POST.");
  const given = new URL(request.url).searchParams.get("pass");
  if (!(await openConnections(context).checkPass("upload", given))) {
    return fail(401, "This link has run out. Get another with get_upload_link.");
  }

  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) return fail(413, "That image is over 4 MB.");
  const extension = detectExtension(bytes);
  if (!extension) return fail(415, "Send a JPEG, PNG, WebP or GIF image as the whole request.");

  const image = await prepare(bytes, extension === "gif").catch(() => null);
  if (!image) return fail(422, "That image couldn't be read. It may be damaged or too large.");

  const { width, height, data } = image;
  const name = newImageName(width, height, extension === "gif" ? "gif" : "webp");
  await openBlobs(context).set(`images/${name}`, new Uint8Array(data).buffer);
  const url = `/media/${name}`;
  return reply({ url, markdown: `![Describe the image here](${url} "Optional caption")` }, 201);
}

async function prepare(bytes: Buffer, isGif: boolean) {
  const image = sharp(bytes, { limitInputPixels: MAX_PIXELS });
  if (isGif) {
    // Kept as it is, so it still moves.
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
