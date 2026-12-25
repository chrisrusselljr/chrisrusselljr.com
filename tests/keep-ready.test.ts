/** Having pages in the cache, and functions running, before anyone waits for them. */
import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { Context, DeploySucceededEvent } from "@netlify/functions";
import afterDeploy from "../netlify/functions/after-deploy.mts";
import studio from "../netlify/functions/studio.mts";
import submit from "../netlify/functions/submit.mts";
import { keepReady } from "../netlify/lib/http/keep-ready.ts";
import { checkJobs } from "../netlify/lib/jobs.ts";
import { startBlobs } from "./helpers/blobs.ts";

const SITE = "https://example.com";
const LISTS: Record<string, unknown> = {
  "/blog/posts.json": [{ post: "hi" }, { post: "bye" }],
  "/projects/projects.json": [{ project: "app" }],
};

/** Answers for the site, and returns the addresses that were opened. */
function pretendSite(broken?: string) {
  const opened: string[] = [];
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    const { origin, pathname, search } = new URL(url);
    if (origin !== SITE) return realFetch(url, options);
    opened.push(pathname + search);
    if (pathname === broken) return new Response("", { status: 500 });
    return Response.json(LISTS[pathname] ?? "");
  });
  return opened;
}

afterEach(() => mock.restoreAll());

test("every page that needs a function is opened once, with the replies to each post", async () => {
  const opened = pretendSite();
  await keepReady(SITE);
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
  const opened = pretendSite("/blog/");
  await assert.rejects(keepReady(SITE), /\/blog\/: answered 500/);
  assert.equal(opened.length, 14);
});

test("a deploy opens its own pages, and the job counts as done", async () => {
  const stopBlobs = await startBlobs();
  try {
    const opened = pretendSite();
    const deploy = {
      id: "1",
      context: "deploy-preview",
      publishedAt: null,
      permalinkUrl: SITE,
      sslUrl: "https://the-live-site.example.com", // what Netlify gives a preview too
    };
    await afterDeploy.deploySucceeded({ deploy } as DeploySucceededEvent);
    assert.ok(opened.includes("/blog/hi/"));
    const { jobs } = await checkJobs({ deploy } as unknown as Context);
    assert.equal(jobs.find(({ job }) => job === "keep-ready")?.isLate, false);
  } finally {
    await stopBlobs();
  }
});

test("HEAD starts the functions behind forms and the studio, and does nothing else", async () => {
  const context = {} as Context;
  for (const [answer, path] of [
    [submit, "/api/message"],
    [studio, "/api/studio/account"],
  ] as const) {
    const response = await answer(new Request(SITE + path, { method: "HEAD" }), context);
    assert.equal(response.status, 204, path);
  }
});
