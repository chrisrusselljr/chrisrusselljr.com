/**
 * Where an app sends a file for a draft, with a link from one of its tools.
 *
 *   POST /mcp/images?pass=          an image, as raw bytes, with a link from get_upload_link. Returns
 *                                   the Markdown that shows it
 *   POST /mcp/videos?pass=&part=    one part of a video, counted from 0, with a link from
 *                                   get_video_upload_link. The add_video tool puts them together
 */
import type { Config, Context } from "@netlify/functions";
import { openConnections } from "../lib/accounts/connections.ts";
import { MAX_BYTES } from "../lib/posts/images.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { imageMarkdown, saveImage } from "../lib/posts/save-image.ts";
import { openBlobs } from "../lib/posts/posts.ts";
import { storePart, VideoPart } from "../lib/posts/videos.ts";
import { refusals } from "../lib/accounts/studio.ts";

export const config: Config = { path: ["/mcp/images", "/mcp/videos"] };

export default refusals(async (request: Request, context: Context) => {
  if (request.method !== "POST") return fail(405, "Send the file with POST.");
  const { pathname, searchParams } = new URL(request.url);
  const isVideo = pathname === "/mcp/videos";
  const pass = await openConnections(context).checkPass("upload", searchParams.get("pass"));
  if (!pass || (isVideo && !pass.video)) {
    const tool = isVideo ? "get_video_upload_link" : "get_upload_link";
    return fail(401, `This link has run out. Get another with ${tool}.`);
  }
  if (isVideo) {
    const part = VideoPart.parse(searchParams.get("part"));
    await storePart(openBlobs(context), pass.video!, part, await request.arrayBuffer());
    return reply({ part }, 201);
  }

  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) return fail(413, "That image is over 4 MB.");
  const { url, animated } = await saveImage(bytes, context);
  return reply(
    { url, animated, markdown: imageMarkdown(url, "Describe the image here", "Caption") },
    201,
  );
});
