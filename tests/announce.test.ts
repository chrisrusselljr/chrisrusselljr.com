/** What search engines are told when a post goes up. Nothing here reaches them. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { Context } from "@netlify/functions";
import { announce } from "../netlify/lib/posts/announce.ts";
import type { Post } from "../netlify/lib/posts/posts.ts";
import { HOST, INDEXNOW_KEY, SITE } from "../src/config.ts";
import { startBlobs } from "./helpers/blobs.ts";

const post = { live: { slug: "hi" } } as Post;
let background: Promise<unknown>[];
let sent: { url: string; body: string }[];
/** The site's own pages, opened so that they're in the cache. */
let opened: string[];
let status: number;
let stopBlobs: () => Promise<void>;

const on = (deploy: string) =>
  ({
    deploy: { context: deploy },
    waitUntil: (work: Promise<unknown>) => background.push(work),
  }) as unknown as Context;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  background = [];
  sent = [];
  opened = [];
  status = 202;
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (String(url).startsWith("http://localhost")) return realFetch(url, options);
    if (String(url).startsWith(SITE)) {
      opened.push(String(url));
      return Response.json([]);
    }
    sent.push({ url: String(url), body: String(options?.body) });
    return new Response("", { status });
  });
  mock.method(console, "log", () => {});
});

afterEach(async () => {
  mock.restoreAll();
  await stopBlobs();
});

test("IndexNow is told a published post's full address, with the key that's on the site", async () => {
  announce(on("production"), post);
  await Promise.all(background);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://api.indexnow.org/indexnow");
  assert.deepEqual(JSON.parse(sent[0].body), {
    host: HOST,
    key: INDEXNOW_KEY,
    keyLocation: `${SITE}/indexnow.txt`,
    urlList: [`${SITE}/blog/hi/`],
  });
  assert.match(INDEXNOW_KEY, /^[a-zA-Z0-9-]{8,128}$/);
});

test("a preview tells nobody, and neither does a draft", async () => {
  announce(on("deploy-preview"), post);
  announce(on("production"), { ...post, live: null });
  await Promise.all(background);
  assert.deepEqual([background.length, sent.length, opened.length], [0, 0, 0]);
});

test("publishing puts the site's pages back in the cache that it emptied", async () => {
  announce(on("production"), post);
  await Promise.all(background);
  assert.ok(opened.includes(`${SITE}/blog/`));
});

test("a search engine that's down never gets in the way of publishing", async () => {
  const logged = mock.method(console, "error", () => {});
  status = 429;
  announce(on("production"), post);
  await Promise.all(background);
  assert.match(logged.mock.calls[0].arguments.join(" "), /IndexNow.*429/);
});
