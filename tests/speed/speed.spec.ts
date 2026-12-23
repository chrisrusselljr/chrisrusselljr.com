/**
 * How fast the finished site is on a mid-range phone with a slow connection. The local server
 * doesn't build pages the way Netlify does, so this serves the result of `npm run build` instead.
 */
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { brotliCompressSync } from "node:zlib";
import { BlobsServer } from "@netlify/blobs/server";
import { expect, test } from "@playwright/test";
import { LONG_POST } from "../helpers/posts.ts";

const PAGES = ["/", "/projects/", "/resume/", "/blog/", `/blog/${LONG_POST}/`, "/guestbook/"];
const RENDERER = ".netlify/v1/functions/ssr/ssr.mjs";
const TYPES: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

// Lighthouse's slow 4G: 150 ms there and back, 1.6 Mbps, and a processor four times slower.
const SLOW_4G = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
};

let blobs: BlobsServer;
let directory: string;
let server: Server;
let site: string;

test.beforeAll(async () => {
  if (!existsSync(RENDERER)) throw new Error("Run `npm run build` first");
  directory = await mkdtemp(join(tmpdir(), "speed-"));
  blobs = new BlobsServer({ directory, token: "test" });
  const { port } = await blobs.start();
  const url = `http://localhost:${port}`;
  const settings = { edgeURL: url, uncachedEdgeURL: url, siteID: "test", token: "test" };
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify(settings)).toString("base64");
  const { default: render } = await import(pathToFileURL(RENDERER).href);

  server = createServer(async ({ url: address }, response) => {
    const { pathname, href } = new URL(address!, site);
    if (pathname.startsWith("/api/")) {
      response.setHeader("Content-Type", "application/json");
      return response.end('{"notes":[],"replies":[],"from":"everyone"}');
    }
    const file = join("dist", pathname.endsWith("/") ? `${pathname}index.html` : pathname);
    const context = { deploy: { context: "deploy-preview" }, ip: "1.1.1.1" };
    const body = existsSync(file)
      ? await readFile(file)
      : Buffer.from(await (await render(new Request(href), context)).arrayBuffer());
    const type = TYPES[extname(file)] ?? "application/octet-stream";
    response.setHeader("Content-Type", type);
    const isText = /text|svg/.test(type);
    if (isText) response.setHeader("Content-Encoding", "br");
    response.end(isText ? brotliCompressSync(body) : body);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  site = `http://localhost:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  server?.close();
  await blobs?.stop();
  if (directory) await rm(directory, { recursive: true });
});

for (const path of PAGES) {
  test(`${path} is quick and steady on a slow phone`, async ({ page }) => {
    const devtools = await page.context().newCDPSession(page);
    await devtools.send("Network.enable");
    await devtools.send("Network.emulateNetworkConditions", SLOW_4G);
    await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    let bytes = 0;
    devtools.on("Network.loadingFinished", ({ encodedDataLength }) => (bytes += encodedDataLength));

    await page.goto(site + path, { waitUntil: "networkidle" });
    const { largestPaint, shift } = await page.evaluate(async () => {
      const read = (type: string) =>
        new Promise<PerformanceEntry[]>((resolve) => {
          new PerformanceObserver((list) => resolve(list.getEntries())).observe({
            type,
            buffered: true,
          });
          setTimeout(resolve, 500, []); // no shifts at all means it's never called
        });
      const shifts = (await read("layout-shift")) as (PerformanceEntry & { value: number })[];
      const paints = await read("largest-contentful-paint");
      return {
        largestPaint: paints.at(-1)!.startTime,
        shift: shifts.reduce((sum, { value }) => sum + value, 0),
      };
    });

    // What Google calls good is 2.5 seconds and 0.1. The size keeps something heavy from creeping in.
    console.log(
      `  ${path} main content after ${Math.round(largestPaint)} ms, moved ${shift.toFixed(3)}, ${Math.round(bytes / 1024)} KB`,
    );
    expect(largestPaint).toBeLessThan(2500);
    expect(shift).toBeLessThan(0.1);
    expect(bytes / 1024).toBeLessThan(300);
  });
}

// Here because the build rewrites the styles, and once turned this off without the local server showing it.
test("the timeline's line draws itself as the page scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 500 });
  await page.goto(site);
  const row = page.locator("dl > div:not(:last-child)").last();
  const drawn = () =>
    row.evaluate((element) => new DOMMatrix(getComputedStyle(element, "::after").transform).d);
  expect(await drawn()).toBe(0);
  await row.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await expect.poll(drawn).toBe(1);
});
