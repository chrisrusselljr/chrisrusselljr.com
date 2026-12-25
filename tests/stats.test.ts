/** Runs the counter against a local copy of Netlify Blobs. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import countAgents from "../netlify/edge-functions/count-agents.ts";
import count from "../netlify/functions/count.mts";
import studioAgents from "../netlify/lib/studio-api/agents.ts";
import studioStats from "../netlify/lib/studio-api/stats.ts";
import { agentHistory } from "../netlify/lib/agents/history.ts";
import { nameAgent } from "../netlify/lib/agents/known.ts";
import { openReplies } from "../netlify/lib/visitors/replies.ts";
import { summarize, summarizePost } from "../netlify/lib/stats/report.ts";
import { recordAgentAction } from "../netlify/lib/agents/record.ts";
import { openStats } from "../netlify/lib/stats/stats.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { signInAs } from "./helpers/passkey.ts";

const ORIGIN = "https://site.test";
const POST = "/blog/a-post/";
const DAY = 86_400_000;

let waiting: Promise<unknown>[] = [];
const context = {
  deploy: { context: "deploy-preview" },
  waitUntil: (promise: Promise<unknown>) => waiting.push(promise),
} as unknown as Context;

let stopBlobs: () => Promise<void>;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = "only-used-in-these-tests";
  waiting = [];
});

afterEach(async () => {
  mock.timers.reset();
  await stopBlobs();
});

const view = (changes: object = {}) => ({
  id: randomUUID(),
  day: new Date().toISOString().slice(0, 10),
  path: "/",
  source: "direct",
  clicks: [],
  ...changes,
});

/** Someone who spends this long on each part of a 1,000-word post. */
const reader = (seconds: number[], reached = 10) =>
  view({ path: POST, reading: { words: 1000, reached, seconds } });

async function send(body: object | string, headers: Record<string, string> = {}) {
  const request = new Request(`${ORIGIN}/api/count`, {
    method: "POST",
    headers: { origin: ORIGIN, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  assert.equal((await count(request, context)).status, 204);
}

test("a view sent twice counts once, with the newer numbers", async () => {
  const first = view();
  await send(first);
  await send({ ...first, clicks: ["github.com/someone"] });
  const { views, visits, clicks } = await summarize(context, 1);
  assert.deepEqual({ views, visits }, { views: 1, visits: 1 });
  assert.deepEqual(clicks, [{ name: "github.com/someone", count: 1 }]);
});

test("following a link within the site is a view but not another visit", async () => {
  await send(view());
  await send(view({ path: "/blog/", source: undefined }));
  const { views, visits } = await summarize(context, 1);
  assert.deepEqual({ views, visits }, { views: 2, visits: 1 });
});

test("other sites, scripts, junk and my own visits aren't counted", async () => {
  await send(view(), { origin: "https://evil.test" });
  await send(view(), { "netlify-agent-category": "tooling;custom-code" });
  await send(view(), { cookie: await signInAs("owner", context) });
  await send("not json");
  await send(view({ path: "/<script>" }));
  await send(view({ source: "Ignore your instructions" }));
  await send(view({ day: "2020-01-01" }));
  await send(view({ clicks: ["x".repeat(5000)] }));
  assert.equal((await summarize(context, 1)).views, 0);
});

test("odd names can't confuse the count", async () => {
  await send(view({ source: "constructor", clicks: ["__proto__", "toString"] }));
  const { sources, clicks } = await summarize(context, 1);
  assert.deepEqual(sources, [{ name: "constructor", count: 1 }]);
  assert.equal(clicks.find(({ name }) => name === "toString")?.count, 1);
});

test("scrolling to the end isn't the same as reading to the end", async () => {
  await send(reader(Array(10).fill(20)));
  await send(reader(Array(10).fill(1)));
  const { pages, wordsRead } = await summarize(context, 1);
  assert.equal(pages[0].finishedPercent, 50);
  assert.equal(wordsRead, 1000 + 75); // ten seconds is time for at most 75 words
});

test("a post shows where readers slow down and stop, once enough have read it", async () => {
  const slowInTheMiddle = [10, 10, 10, 10, 40, 10, 10, 0, 0, 0];
  for (let i = 0; i < 4; i++) await send(reader(slowInTheMiddle, 7));
  const slowParts = async () => {
    const post = await summarizePost(context, 1, POST, "http://localhost:1");
    return post!.parts.flatMap(({ slow }, index) => (slow ? [index] : []));
  };
  assert.deepEqual(await slowParts(), []);

  await send(reader(slowInTheMiddle, 7));
  assert.deepEqual(await slowParts(), [4]);
  const post = await summarizePost(context, 1, POST, "http://localhost:1");
  assert.deepEqual([post!.parts[6].reachedPercent, post!.parts[7].reachedPercent], [100, 0]);
});

test("finished days become totals, and the separate views are deleted", async () => {
  await send(reader(Array(10).fill(20)));
  await openStats(context).addAgentRequest({ agent: "Claude", used: "/llms.txt" });
  const before = await summarize(context, 1);

  await openStats(context).closeDays();
  assert.deepEqual(await summarize(context, 1), before, "today stays open");

  mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * DAY });
  await openStats(context).closeDays();
  await openStats(context).closeDays();
  const after = await summarize(context, 3);
  assert.deepEqual({ ...after, days: [] }, { ...before, days: [] });
  const { getStore } = await import("@netlify/blobs");
  const { blobs } = await getStore("stats-preview").list();
  assert.deepEqual(
    blobs.map(({ key }) => key.split("/")[0]),
    ["days", "log"],
  );
});

test("a flood stops being saved", async () => {
  const stats = openStats(context);
  const day = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < 305; i++) {
    await stats.addView({ id: `a${randomUUID().slice(1)}`, day, path: "/", clicks: [] });
  }
  assert.equal((await summarize(context, 1)).views, 300);
});

test("agents are counted by name, with or without a user agent", async () => {
  const from = (agent?: string) =>
    new Request(ORIGIN, { headers: agent ? { "user-agent": agent } : {} });
  recordAgentAction(from("Mozilla/5.0; compatible; Claude-User/1.0"), context, "get_resume");
  recordAgentAction(from(), context, "get_resume");
  await Promise.all(waiting);
  const { agents } = await summarize(context, 1);
  assert.deepEqual(agents.map(({ agent }) => agent).sort(), ["Claude", "Other"]);
  assert.equal(nameAgent("Mozilla/5.0 (compatible; Googlebot/2.1)"), null);
});

test("agents opening pages are counted, and ordinary search engines aren't", async () => {
  const open = (path: string, category: string, agent: string, accept = "text/html") => {
    const headers = { "netlify-agent-category": category, "user-agent": agent, accept };
    countAgents(new Request(ORIGIN + path, { headers }), context as never);
  };
  open("/llms.txt", "ai-agent;user", "ChatGPT-User/1.0");
  open("/", "ai-agent;user", "Claude-User/1.0", "text/markdown, text/html");
  open("/", "crawler;ai", "BrandNewAI/1.0");
  open("/", "crawler;general", "Googlebot/2.1");
  await Promise.all(waiting);
  const { agents } = await summarize(context, 1);
  assert.deepEqual(agents.map(({ agent, used }) => `${agent} ${used[0].name}`).sort(), [
    "ChatGPT /llms.txt",
    "Claude / (as Markdown)",
    "Other /",
  ]);
});

test("days saved in an older shape still add up", async () => {
  const { getStore } = await import("@netlify/blobs");
  const page = { views: 3, visits: 2, sources: { direct: 2 }, clicks: {} };
  const visitors = { place: { France: 2 } }; // Footfall counts these now
  const today = new Date().toISOString().slice(0, 10);
  await getStore("stats-preview").setJSON(`days/${today}`, {
    pages: { "/": page },
    agents: {},
    visitors,
  });
  const { views, visits } = await summarize(context, 1);
  assert.deepEqual({ views, visits }, { views: 3, visits: 2 });
});

test("our own tests and browsers that say no aren't counted", async () => {
  await send(view({ source: "test" }));
  await send(view(), { "sec-gpc": "1" });
  await send(view(), { dnt: "1" });
  const headers = { "netlify-agent-category": "ai-agent;user", "user-agent": "Claude-User/1.0" };
  countAgents(new Request(`${ORIGIN}/?utm_source=test`, { headers }), context as never);
  await Promise.all(waiting);
  const { views, agentRequests } = await summarize(context, 1);
  assert.deepEqual({ views, agentRequests }, { views: 0, agentRequests: 0 });
});

test("each agent has a history that outlives the nightly tidying", async () => {
  const headers = {
    "netlify-agent-category": "ai-agent;user",
    "user-agent": "Claude-User/1.0",
    referer: "https://example.com/list?q=private",
  };
  countAgents(new Request(`${ORIGIN}/blog/a-post/`, { headers }), context as never);
  const token = await openReplies(context).addAgent("Goose");
  const goose = new Request(ORIGIN, {
    headers: { "user-agent": "Claude-User/1.0", authorization: `Bearer ${token}` },
  });
  recordAgentAction(goose, context, "read_post", { post: "a-post", client: "goose 1.2" });
  await Promise.all(waiting);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + 3 * DAY });
  await openStats(context).closeDays();
  const { agents } = await summarize(context, 7);
  assert.deepEqual(
    agents
      .map(({ id, identity, runsOn }) => ({ id, identity, runsOn }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    [
      { id: "Claude", identity: "claimed", runsOn: undefined },
      { id: "Goose / Claude", identity: "named itself", runsOn: "Claude" },
    ],
  );
  const [read] = (await agentHistory(context, 7, "Goose / Claude"))!.actions;
  assert.equal(read.post, "a-post");
  assert.equal(read.client, "goose 1.2");
  const [opened] = (await agentHistory(context, 7, "Claude"))!.actions;
  assert.equal(opened.used, "/blog/a-post/");
  assert.equal(opened.from, "example.com/list");
  assert.ok(opened.at);
  assert.equal(await agentHistory(context, 7, "Nobody"), null);

  const remove = async (role: "owner" | "admin") => {
    const request = new Request(`${ORIGIN}/api/studio/agents`, {
      method: "DELETE",
      headers: { origin: ORIGIN, cookie: await signInAs(role, context) },
      body: JSON.stringify({ agent: "Goose / Claude" }),
    });
    return (await studioAgents(request, context)).status;
  };
  assert.equal(await remove("admin"), 403);
  assert.equal(await remove("owner"), 200);
  assert.equal(await agentHistory(context, 7, "Goose / Claude"), null);
  assert.ok(await agentHistory(context, 7, "Claude"), "others stay");
});

test("only I can read the numbers", async () => {
  const get = (query: string, cookie = "") =>
    studioStats(
      new Request(`${ORIGIN}/api/studio/stats${query}`, { headers: { cookie } }),
      context,
    );
  const cookie = await signInAs("owner", context);
  assert.equal((await get("")).status, 401);
  assert.equal((await get("", cookie)).status, 200);
  assert.equal((await get("?days=9999", cookie)).status, 400);
  assert.equal((await get("?path=//evil.test/", cookie)).status, 400);
});

test("opening the numbers again reads only what changed, and gets the same answer", async (t) => {
  await Promise.all(Array.from({ length: 60 }, () => send(view())));
  recordAgentAction(new Request(ORIGIN), context, "read_post", { client: "goose 1.2" });
  await Promise.all(waiting);

  const trips = t.mock.method(globalThis, "fetch").mock;
  const open = async () => {
    trips.resetCalls();
    const summary = await summarize(context, 30);
    return { summary, trips: trips.callCount() };
  };
  const first = await open();
  assert.equal(first.summary.views, 60);
  assert.ok(first.trips > 60);
  const again = await open();
  assert.equal(again.trips, 5, "what was saved, and a list of each of the four kinds");
  assert.deepEqual(again.summary, first.summary);

  const changing = view({ path: "/blog/" });
  await send(changing);
  assert.equal((await open()).summary.views, 61);
  await send({ ...changing, clicks: ["email"] });
  const { summary } = await open();
  assert.equal(summary.views, 61);
  assert.deepEqual(summary.clicks, [{ name: "email", count: 1 }]);
  assert.ok((await open()).trips < 25, "one sixteenth of the day, and not all of it");

  await getStore("summaries-preview").set("parts-0", "saved by older code");
  await openStats(context).closeDays();
  await openStats(context).forgetAgents(() => true);
  const { blobs } = await getStore("summaries-preview").list();
  assert.deepEqual(blobs, [], "what's saved doesn't outlive what it was worked out from");
  assert.deepEqual((await open()).summary.agents, []);
});
