/** What the site tells Footfall, and what it leaves out. Nothing here reaches it. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, type Mock, test } from "node:test";
import type { Context } from "@netlify/functions";
import countAgents from "../netlify/edge-functions/count-agents.ts";
import footfall from "../netlify/functions/footfall.mts";
import studioFootfall from "../netlify/functions/studio-footfall.mts";
import { announce } from "../netlify/lib/posts/announce.ts";
import type { Post } from "../netlify/lib/posts/posts.ts";
import { signInAs } from "./helpers/passkey.ts";
import { call, claude, ORIGIN } from "./helpers/studio.ts";

const FOOTFALL = "https://footfall.test";
const SETTINGS = {
  FOOTFALL_URL: FOOTFALL,
  FOOTFALL_SEND_KEY: "a-key-that-only-sends",
  FOOTFALL_OWNER_KEY: "a-key-that-reads-and-changes",
};
const ADDRESS = "203.0.113.7";
const PHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Mobile Safari/604";
const HIT = { events: [{ kind: "view", name: "/" }], source: "linkedin.com" };

let sent: { path: string; key: string; body: Record<string, any> }[];
let answer: () => Response;
let background: Promise<unknown>[];
let warn: Mock<typeof console.warn>;

const on = (deploy: string) =>
  ({
    deploy: { context: deploy },
    ip: ADDRESS,
    geo: { subdivision: { name: "Texas" }, country: { name: "United States" } },
    waitUntil: (work: Promise<unknown>) => background.push(work),
  }) as unknown as Context;
const live = on("production");

beforeEach(() => {
  Object.assign(process.env, SETTINGS);
  sent = [];
  background = [];
  answer = () => Response.json({ url: `${FOOTFALL}/door/once` });
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    const { origin, pathname } = new URL(String(url));
    if (origin.startsWith("http://localhost")) return realFetch(url, options);
    if (origin !== FOOTFALL) return new Response("", { status: 202 });
    const key = new Headers(options?.headers).get("authorization") ?? "";
    sent.push({ path: pathname, key, body: JSON.parse(String(options?.body ?? "null")) });
    return answer();
  });
  mock.method(console, "log", () => {});
  warn = mock.method(console, "warn", () => {});
});

afterEach(() => {
  for (const name of Object.keys(SETTINGS)) delete process.env[name];
});

async function post(body: unknown, headers: Record<string, string> = {}, context = live) {
  const request = new Request(`${ORIGIN}/api/footfall`, {
    method: "POST",
    headers: { origin: ORIGIN, "user-agent": PHONE, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  assert.equal((await footfall(request, context)).status, 204);
}

test("what a visitor did is passed on with the key that can only send", async () => {
  await post({ ...HIT, product: "someone-elses", visitor: { address: "1.1.1.1" } });
  assert.deepEqual(sent, [
    {
      path: "/collect",
      key: `Bearer ${SETTINGS.FOOTFALL_SEND_KEY}`,
      body: {
        ...HIT,
        product: "site",
        visitor: { address: ADDRESS, userAgent: PHONE, place: "Texas, United States" },
      },
    },
  ]);
});

test("whoever isn't counted isn't passed on either", async () => {
  await post(HIT, { "sec-gpc": "1" });
  await post(HIT, { dnt: "1" });
  await post(HIT, { origin: "https://another.test" });
  await post(HIT, { "netlify-agent-category": "crawler" });
  await post(HIT, { cookie: await signInAs("owner", live) });
  await post({ ...HIT, source: "test" });
  await post("not json");
  await post({ events: [] });
  await post(HIT, {}, on("deploy-preview"));
  delete process.env.FOOTFALL_SEND_KEY;
  await post(HIT);
  assert.deepEqual(sent, []);
});

test("visitors never notice when Footfall is down", async () => {
  answer = () => new Response("", { status: 500 });
  await post(HIT);
  answer = () => {
    throw new TypeError("fetch failed");
  };
  await post(HIT);
  assert.equal(sent.length, 2);
  // What went wrong is logged, and who it was isn't.
  const logged = JSON.stringify(warn.mock.calls.map((call) => call.arguments));
  assert.match(logged, /Footfall answered 500/);
  assert.doesNotMatch(logged, /203\.0\.113\.7|iPhone/);
});

test("the script comes by way of this site, and only while it's on", async () => {
  answer = () => new Response("counter()");
  const get = () => footfall(new Request(`${ORIGIN}/api/footfall`), live);
  const script = await get();
  assert.equal(await script.text(), "counter()");
  assert.match(script.headers.get("content-type")!, /^text\/javascript/);
  answer = () => new Response("", { status: 500 });
  assert.equal((await get()).status, 502);
  delete process.env.FOOTFALL_URL;
  assert.equal((await get()).status, 404);
});

test("an AI agent is passed on with why it came, and that nobody proved who it is", async () => {
  const headers = { "user-agent": "ClaudeBot/1.0", "netlify-agent-category": "ai-agent" };
  countAgents(new Request(`${ORIGIN}/llms.txt`, { headers }), live as never);
  await Promise.all(background);
  assert.equal(sent.length, 1);
  const { events, agent, visitor } = sent[0].body;
  assert.deepEqual(events, [{ kind: "view", name: "/llms.txt" }]);
  assert.deepEqual(agent, {
    name: "Anthropic training",
    why: "Training",
    proof: "Only its word for it",
  });
  assert.equal(visitor.place, "United States");
});

test("a new post goes on the chart, and a change to it doesn't", async () => {
  // It's still the day before where the chart is.
  const firstAt = "2026-12-25T03:00:00.000Z";
  const post = { title: "A post", live: { slug: "a-post", firstAt, at: firstAt } } as Post;
  announce(live, post);
  await Promise.all(background);
  const marks = () => sent.filter(({ path }) => path === "/api/marks").map(({ body }) => body);
  assert.deepEqual(marks(), [{ product: "site", day: "2026-12-24", name: "A post" }]);
  announce(live, { ...post, live: { ...post.live!, at: "2026-12-26T03:00:00.000Z" } });
  await Promise.all(background);
  assert.equal(marks().length, 1);
});

test("only I can open Footfall from the studio", async () => {
  const open = async (role: "owner" | "admin") =>
    call(studioFootfall, "POST", "/api/studio/footfall", {
      cookie: await signInAs(role, live),
      deploy: "production",
    });
  assert.deepEqual((await open("owner")).data, { url: `${FOOTFALL}/door/once` });
  assert.equal(sent[0].key, `Bearer ${SETTINGS.FOOTFALL_OWNER_KEY}`);
  assert.equal((await open("admin")).status, 403);
  assert.equal(sent.length, 1);
});

test("Claude can ask about visits, save steps and mark the chart", async () => {
  const use = await claude();
  answer = () => Response.json({ now: { visits: 3 } });
  const where = { source: "linkedin.com" };
  assert.equal((await use("get_visits", { days: 7, where })).data.now.visits, 3);
  assert.deepEqual(sent[0].body, { product: "site", days: 7, who: "people", where });
  await use("save_visit_steps", { steps: ["/", "/message/"] });
  await use("mark_visit_chart", { product: "updog", day: "2026-12-24", name: "0.2.0" });
  assert.deepEqual(
    sent.slice(1).map(({ path, body }) => [path, body.product]),
    [
      ["/api/steps", "site"],
      ["/api/marks", "updog"],
    ],
  );
  answer = () => Response.json({ problem: "There's no such day." }, { status: 400 });
  assert.match((await use("get_visits")).text, /no such day/);
});

test("without its settings, Claude isn't offered those tools", async () => {
  delete process.env.FOOTFALL_URL;
  const use = await claude();
  assert.match((await use("get_visits")).text, /not found/i);
});
