/** An empty local copy of Netlify Blobs, so tests can read and write without touching the live site. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobsServer } from "@netlify/blobs/server";

/** Points the site's code at a new, empty copy. Returns what stops and deletes it. */
export async function startBlobs() {
  const directory = await mkdtemp(join(tmpdir(), "blobs-"));
  const server = new BlobsServer({ directory, token: "test" });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  const settings = { edgeURL: url, uncachedEdgeURL: url, siteID: "test", token: "test" };
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify(settings)).toString("base64");
  return async () => {
    await server.stop();
    await rm(directory, { recursive: true });
  };
}
