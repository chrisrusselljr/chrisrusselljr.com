/** Having pages in the cache, and functions running, before anyone waits for them. */
import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { Context, DeploySucceededEvent } from "@netlify/functions";
import afterDeploy from "../netlify/functions/after-deploy.mts";
import submit from "../netlify/functions/submit.mts";
import { keepReady } from "../netlify/lib/http/keep-ready.ts";
import { checkJobs } from "../netlify/lib/jobs.ts";
import { SITE as LIVE } from "../src/config.ts";
import { startBlobs } from "./helpers/blobs.ts";

const PREVIEW = "https://preview.example.com";
const LISTS: Record<string, unknown> = {
  "/blog/posts.json": [{ post: "hi" }, { post: "bye" }],
  "/projects/projects.json": [{ project: "app" }],
};

/** Answers for the site, and returns the addresses that were opened. */
function pretendSite(site: string, broken?: string) {
  const opened: string[] = [];
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    const { origin, pathname, search } = new URL(url);
    if (origin !== site) return realFetch(url, options);
    opened.push(pathname + search);
    if (pathname === broken) return new Response("", { status: 500 });
    return Response.json(LISTS[pathname] ?? "");
  });
  return opened;
}

afterEach(() => mock.restoreAll());

test("every page that needs a function is opened once, with the replies to each post", async () => {
  const opened = pretendSite(PREVIEW);
  await keepReady(PREVIEW);
  assert.deepEqual(opened.toSorted(), [
    "/",
    "/agents/",
    "/api/guestbook",
    "/api/replies?post=bye",
    "/api/replies?post=hi",
    "/blog/",
    "/blog/bye/",
    "/blog/hi/",
    "/blog/posts.json",
    "/blog/sitemap.xml",
    "/llms.txt",
    "/projects/app/",
    "/projects/projects.json",
    "/rss.xml",
  ]);
});

test("a page that fails is named, and the others are still opened", async () => {
  const opened = pretendSite(PREVIEW, "/blog/");
  await assert.rejects(keepReady(PREVIEW), /\/blog\/: answered 500/);
  assert.equal(opened.length, 14);
});

test("a preview opens its own pages, and the job counts as done", async () => {
  const stopBlobs = await startBlobs();
  try {
    const opened = pretendSite(PREVIEW);
    const deploy = await deployed("deploy-preview");
    assert.ok(opened.includes("/blog/hi/"));
    const { jobs } = await checkJobs({ deploy } as unknown as Context);
    assert.equal(jobs.find(({ job }) => job === "keep-ready")?.isLate, false);
  } finally {
    await stopBlobs();
  }
});

test("the live site is opened where visitors go, because its permalink has another cache", async () => {
  const stopBlobs = await startBlobs();
  try {
    const opened = pretendSite(LIVE);
    await deployed("production");
    assert.ok(opened.includes("/blog/hi/"));
  } finally {
    await stopBlobs();
  }
});

/** Tells the site about a deploy, the way Netlify does. */
async function deployed(context: string) {
  const deploy = { id: "1", context, publishedAt: null, permalinkUrl: PREVIEW, sslUrl: LIVE };
  await afterDeploy.deploySucceeded({ deploy } as DeploySucceededEvent);
  return deploy;
}

test("GET starts the function behind the forms, and does nothing else", async () => {
  const response = await submit(new Request(`${PREVIEW}/api/message`), {} as Context);
  assert.equal(response.status, 204);
});
