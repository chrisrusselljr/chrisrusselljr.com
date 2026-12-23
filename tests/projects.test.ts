/** What agents and search engines are told about a project, and where its latest release comes from. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { Context } from "@netlify/functions";
import { latestRelease } from "../netlify/lib/releases.ts";
import resume from "../public/resume.json" with { type: "json" };
import { SITE } from "../src/config.ts";
import { afterPost } from "../src/lib/next-steps.ts";
import {
  asJson,
  asMarkdown,
  findPost,
  findProject,
  pathOf,
  structuredData,
} from "../src/lib/projects.ts";
import { PROJECTS } from "../src/projects.ts";
import { startBlobs } from "./helpers/blobs.ts";

const HERE = "https://preview.test";
const HOUR = 60 * 60 * 1000;
const context = { deploy: { context: "deploy-preview" } } as unknown as Context;
const [project] = PROJECTS;
const about = { ...project, post: "first-address" };
const post = {
  title: "The story",
  description: "How it was made.",
  url: "/blog/new-address/",
  firstUrl: "/blog/first-address/",
  publishedAt: new Date("2026-01-02"),
};
const release = {
  version: "1.2.3",
  publishedAt: "2026-01-02T03:04:05Z",
  url: `${project.repo}/releases/tag/v1.2.3`,
  files: [{ name: "App.zip", url: `${project.repo}/App.zip`, bytes: 1000 }],
};

let stopBlobs: () => Promise<void>;
let github: () => Response;
let asked: string[];

beforeEach(async () => {
  stopBlobs = await startBlobs();
  asked = [];
  github = () =>
    Response.json({
      tag_name: "v1.2.3",
      published_at: release.publishedAt,
      html_url: release.url,
      assets: [{ name: "App.zip", browser_download_url: `${project.repo}/App.zip`, size: 1000 }],
    });
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (!String(url).startsWith("https://api.github.com/")) return realFetch(url, options);
    asked.push(String(url));
    return github();
  });
  mock.method(console, "warn", () => {});
});

afterEach(async () => {
  mock.timers.reset();
  mock.restoreAll();
  await stopBlobs();
});

test("the latest release comes from GitHub, at most once an hour", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  assert.deepEqual(await latestRelease(project.repo, context), release);
  assert.deepEqual(await latestRelease(project.repo, context), release);
  const name = new URL(project.repo).pathname;
  assert.deepEqual(asked, [`https://api.github.com/repos${name}/releases/latest`]);
  mock.timers.tick(HOUR + 1);
  await latestRelease(project.repo, context);
  assert.equal(asked.length, 2);
});

test("when GitHub doesn't answer, the last release it gave is still there", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const working = github;
  github = () => new Response("{}", { status: 403 });
  assert.equal(await latestRelease(project.repo, context), undefined);
  assert.equal(await latestRelease(project.repo, context), undefined);
  assert.equal(asked.length, 1, "a failed check also waits an hour");
  github = working;
  mock.timers.tick(HOUR + 1);
  assert.deepEqual(await latestRelease(project.repo, context), release);
  mock.timers.tick(HOUR + 1);
  github = () => new Response("not JSON");
  assert.deepEqual(await latestRelease(project.repo, context), release);
});

test("a project is matched to its post, even after the post moves", () => {
  assert.equal(findPost(about, [{ ...post, firstUrl: undefined }, post]), post);
  assert.equal(findProject([about], post), about);
  const other = { ...post, url: "/blog/other/", firstUrl: undefined };
  assert.equal(findPost(about, [other]), undefined);
  assert.equal(findProject([{ ...about, post: undefined }], other), undefined);
});

test("programs get everything they need to open the code", () => {
  const json = asJson(about, { release, post }, HERE);
  assert.equal(json.clone, `git clone ${project.repo}.git`);
  assert.equal(json.license, project.license);
  assert.deepEqual(json.latestRelease, release);
  assert.ok(json.startReading.length);
  for (const { url } of json.startReading) assert.ok(url.startsWith(`${project.repo}/`));
  assert.equal(json.markdown, `${HERE}/projects/${project.slug}.md`);
  assert.equal(json.post?.markdown, `${HERE}/blog/new-address.md`);
  assert.equal(asJson(about, {}, HERE).latestRelease, null);
});

test("agents get the same in Markdown, and it ends with what they could do", () => {
  const text = asMarkdown(about, { release, post }, HERE);
  const json = asJson(about, { release, post }, HERE);
  for (const fact of [json.repo, json.clone, json.license, release.version, json.issues]) {
    assert.ok(text.includes(fact), fact);
  }
  for (const { path, url } of json.startReading)
    assert.ok(text.includes(`[${path}](${url})`), path);
  assert.doesNotMatch(text, /undefined|\]\(\//, "every link is a full address");

  const [, next] = text.split("## What you could do next");
  assert.match(next, /Review it/);
  assert.match(next, /GitHub issue/);
  assert.match(next, /reply_to_post and "new-address"/);
  assert.match(next, /get their OK first/);

  const alone = asMarkdown(about, {}, HERE);
  assert.doesNotMatch(alone, /undefined|reply_to_post|Latest release/);
  assert.match(alone, /get their OK first/);
});

test("a post leads to its project, or to all of them", () => {
  const next = afterPost(post, about, HERE);
  assert.ok(next.includes(`${HERE}/projects/${project.slug}.md`));
  assert.match(next, /get their OK first/);
  assert.ok(afterPost(post, undefined, HERE).includes(`${HERE}/projects/projects.json`));
});

test("search engines are told it's source code, and where it is", () => {
  const data = structuredData(about, { release, post }, { name: "Me" });
  assert.equal(data["@type"], "SoftwareSourceCode");
  assert.equal(data.codeRepository, project.repo);
  assert.equal(data.url, SITE + pathOf(project));
  assert.equal(data.version, "1.2.3");
  assert.equal(data.subjectOf?.url, `${SITE}/blog/new-address/`);
  assert.ok(!("version" in structuredData(about, {}, {})));
});

test("the resume has every project", () => {
  const listed = resume.projects.map(({ name, description, url, repository }) => ({
    name,
    description,
    url,
    repository,
  }));
  const expected = PROJECTS.map((project) => ({
    name: project.name,
    description: project.description,
    url: SITE + pathOf(project),
    repository: project.repo,
  }));
  assert.deepEqual(listed, expected);
});
