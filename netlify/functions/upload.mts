/**
 * Where an app sends an image file for a draft, with a link from its get_upload_link tool.
 *
 *   POST /mcp/images?pass=    the image, as raw bytes. Returns the Markdown that shows it
 */
import type { Config, Context } from "@netlify/functions";
import { openConnections } from "../lib/connections.ts";
import { MAX_BYTES } from "../lib/images.ts";
import { fail, reply } from "../lib/reply.ts";
import { imageMarkdown, saveImage } from "../lib/save-image.ts";
import { refusals } from "../lib/studio.ts";

export const config: Config = { path: "/mcp/images" };

export default refusals(async (request: Request, context: Context) => {
  if (request.method !== "POST") return fail(405, "Send the image with POST.");
  const given = new URL(request.url).searchParams.get("pass");
  if (!(await openConnections(context).checkPass("upload", given))) {
    return fail(401, "This link has run out. Get another with get_upload_link.");
  }

  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) return fail(413, "That image is over 4 MB.");
  const url = await saveImage(bytes, context);
  return reply({ url, markdown: imageMarkdown(url, "Describe the image here", "Caption") }, 201);
});
