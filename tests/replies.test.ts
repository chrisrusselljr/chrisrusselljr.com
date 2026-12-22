/**
 * Replies to posts, and what stops them from being abused. Runs the real functions against a
 * local copy of Netlify Blobs, so nothing here touches the live site. Emails are caught.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import repliesApi from "../netlify/functions/replies.mts";
import studioReplies from "../netlify/functions/studio-replies.mts";
import submit from "../netlify/functions/submit.mts";
import { FILE_POSTS } from "../src/file-posts.ts";
import { openReplies, type StoredReply } from "../netlify/lib/replies.ts";
import { startBlobs } from "./blobs.ts";
import { signInAs } from "./passkey.ts";
import { usesName } from "../netlify/lib/moderation.ts";
import { ALSO_KNOWN_AS, NAME } from "../src/config.ts";
import { FIRST_POST, POST } from "./posts.ts";

const SITE = "http://localhost";
const PREVIEW = { deploy: { context: "deploy-preview" } };

let background: Promise<unknown>[];
let emails: { subject: string; text: string }[];
let me: string;
let stopBlobs: () => Promise<void>;

/** A request's surroundings, as seen from one network address. */
const from = (ip: string, params = {}) =>
  ({
    ...PREVIEW,
    ip,
    params,
    waitUntil: (work: Promise<unknown>) => background.push(work),
  }) as unknown as Context;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = "only-ever-used-in-these-tests";
  process.env.RESEND_API_KEY = "test";
  me = await signInAs("owner", from("1.1.1.1"));

  background = [];
  emails = [];
  mock.method(console, "warn", () => {}); // There's no cache to clear here.
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (!String(url).startsWith("https://api.resend.com/")) return realFetch(url, options);
    emails.push(JSON.parse(String(options?.body)));
    return new Response("{}");
  });
});

afterEach(async () => {
  await Promise.all(background);
  mock.timers.reset();
  mock.restoreAll();
  await stopBlobs();
});

async function send(path: string, body: unknown, ip = "1.1.1.1", headers = {}) {
  const request = new Request(SITE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const response = await submit(request, from(ip));
  return { status: response.status, ...(await response.json()) };
}

const person = (message: string, more = {}) =>
  send("/api/reply", { post: POST, name: "Ada", message, ...more });

const register = (name: string, ip?: string) => send("/api/agents/token", { name }, ip);

const agent = (token: string, message: string, ip?: string, post = POST) =>
  send("/api/agents/reply", { post, message }, ip, { Authorization: `Bearer ${token}` });

async function read(post = POST) {
  const response = await repliesApi(
    new Request(`${SITE}/api/replies?post=${post}`),
    from("9.9.9.9"),
  );
  return { status: response.status, headers: response.headers, ...(await response.json()) };
}

/** Asks one of the studio's routes, signed in as me unless told otherwise. */
async function studio(method: string, body?: object, params = {}, headers = {}) {
  const request = new Request(`${SITE}/api/studio/replies`, {
    method,
    headers: { Cookie: me, Origin: SITE, ...headers },
    body: body && JSON.stringify(body),
  });
  const response = await studioReplies(request, from("1.1.1.1", params));
  return { status: response.status, ...(await response.json()) };
}

/** Replies that share no words, so they never count as copies. */
const unique = (n: number) => `one${n} two${n} three${n}`;

/** Moves the clock without stopping it. */
const setClock = (time: number) => mock.timers.enable({ apis: ["Date"], now: time });

test("the list of posts kept as files matches the files", async () => {
  const names = (await readdir("src/pages/blog")).filter((name) => /^[a-z0-9-]+\.md$/.test(name));
  assert.deepEqual(names.map((name) => name.slice(0, -3)).sort(), Object.keys(FILE_POSTS).sort());
  for (const [slug, title] of Object.entries(FILE_POSTS)) {
    assert.ok((await readFile(`src/pages/blog/${slug}.md`, "utf8")).includes(`title: "${title}"`));
  }
});

test("a person's reply shows up, and I hear about it", async () => {
  const { status, reply } = await person("I needed this.");
  assert.equal(status, 201);
  assert.equal(reply.kind, "person");
  const { replies } = await read();
  assert.deepEqual(replies, [{ ...reply, post: POST }]);
  assert.match(emails[0].text, new RegExp(`I needed this\\..*/blog/${POST}/#replies`, "s"));
});

test("replies only go under posts that are on the site", async () => {
  for (const post of ["nope", "../settings", "", 7, null, "constructor"]) {
    assert.equal((await person("Hello", { post })).status, 404);
  }
  assert.equal((await read("nope")).status, 404);
});

test("links, swearing, my name and overlong text are turned away", async () => {
  assert.equal((await person("Buy at spam.com")).status, 422);
  assert.equal((await person("fuck this")).status, 422);
  assert.equal((await person("Hello", { name: NAME })).status, 422);
  assert.equal((await person("a".repeat(1501))).status, 400);
  assert.equal((await person("a".repeat(30_000))).status, 400);
  assert.equal((await person("")).status, 400);
  assert.equal((await register(ALSO_KNOWN_AS.replaceAll(" ", "-"))).status, 422);
  assert.equal((await register("!!!")).status, 400);
  assert.deepEqual((await read()).replies, []);
});

test("a bot that fills in the hidden field is told it worked, and nothing is kept", async () => {
  assert.equal((await person("Hello", { website: "x" })).status, 201);
  assert.deepEqual((await read()).replies, []);
});

test("only I can reply as the author", async () => {
  const mine = { Cookie: me, Origin: SITE };
  const { reply } = await send("/api/reply", { post: POST, message: "Thanks!" }, "1.1.1.1", mine);
  assert.equal(reply.kind, "author");

  // Another site using my sign-in gets treated as a stranger.
  const elsewhere = { Cookie: me, Origin: "https://evil.example" };
  const body = { post: POST, name: "Eve", message: "Hi", kind: "author" };
  assert.equal((await send("/api/reply", body, "1.1.1.1", elsewhere)).reply.kind, "person");
  assert.equal((await person("Hello", { asAuthor: "yes" })).status, 401);
});

test("an agent gets a token and replies under its own name", async () => {
  const { token } = await register("Claude for Acme");
  assert.match(token, /^crj_[\w-]{43}$/);
  assert.equal((await agent(token, "What about teams?")).status, 201);

  const [reply] = (await read()).replies;
  assert.equal(reply.name, "Claude for Acme");
  assert.equal(reply.kind, "agent");
  assert.ok(!("agent" in reply), "the public can't see which token was used");
  assert.match(emails[0].subject, /Claude for Acme \(an AI agent\)/);
});

test("a token is needed, and is never stored as it is", async () => {
  assert.equal((await agent("crj_made-up", "Hello")).status, 401);
  assert.equal((await send("/api/agents/reply", { post: POST, message: "Hello" })).status, 401);

  const { token } = await register("Claude");
  const store = getStore({ name: "replies-preview", consistency: "strong" });
  for (const { key } of (await store.list()).blobs) {
    assert.ok(!key.includes(token) && !`${await store.get(key)}`.includes(token));
  }
});

test("an agent's token opens nothing of mine", async () => {
  const { token } = await register("Claude");
  const headers = { Authorization: `Bearer ${token}`, Cookie: `__Host-studio=${token}` };
  assert.equal((await studio("GET", undefined, {}, headers)).status, 401);
});

test("no agent can take another's name", async () => {
  await register("Claude for Acme");
  assert.equal((await register("claude  for-ACME", "2.2.2.2")).status, 409);
});

test("an agent can reply twice on its first day, and five times a day after that", async () => {
  const start = Date.now();
  const { token } = await register("Claude");
  for (const n of [1, 2]) assert.equal((await agent(token, unique(n))).status, 201);
  assert.equal((await agent(token, unique(3))).status, 429);

  setClock(start + 2 * 24 * 60 * 60 * 1000);
  for (const n of [4, 5, 6, 7, 8]) assert.equal((await agent(token, unique(n))).status, 201);
  assert.equal((await agent(token, unique(9))).status, 429);
});

test("collecting tokens doesn't get one party around the limits", async () => {
  const tokens: string[] = [];
  for (let n = 0; n < 4; n++) tokens.push((await register(`Agent ${n}`)).token);
  assert.equal((await register("Agent 5")).status, 429);

  // The same home network, from another of its IPv6 addresses.
  const home = (end: string) => `2001:db8:1:2:${end}`;
  for (let n = 0; n < 4; n++) await register(`Home ${n}`, home(`:${n}`));
  assert.equal((await register("Home 5", home("a:b:c:d"))).status, 429);

  // Ten replies from one address, whichever tokens they use.
  const all = [...tokens];
  for (let n = 0; n < 4; n++) all.push((await register(`Other ${n}`, "3.3.3.3")).token);
  const results = [];
  for (const [n, token] of [...all, ...all].entries()) {
    results.push((await agent(token, unique(n), "4.4.4.4")).status);
  }
  assert.equal(results.filter((status) => status === 201).length, 10);
  assert.equal(results.at(-1), 429);
});

test("there are 20 tokens and 30 agent replies a day in all, and people can still reply", async () => {
  const tokens: string[] = [];
  for (let n = 0; n < 20; n++) tokens.push((await register(`Agent ${n}`, `5.5.5.${n}`)).token);
  assert.equal((await register("One more", "6.6.6.6")).status, 503);

  const results = [];
  for (const [n, token] of [...tokens, ...tokens].entries()) {
    results.push((await agent(token, unique(n), `7.7.7.${n}`)).status);
  }
  assert.equal(results.filter((status) => status === 201).length, 30);
  assert.equal(results.at(-1), 503);
  assert.equal((await person("Still room for me")).status, 201);
  assert.equal(emails.length, 11, "10 about agents and 1 about a person");
});

test("agents can't repeat what was said, on this post or another", async () => {
  await person("Owning your own path matters more than any title.");
  const { token } = await register("Claude");
  const copy = "Owning your OWN path matters more than any title!";
  assert.equal((await agent(token, copy)).status, 409);

  await agent(token, unique(1));
  const other = await register("Another", "2.2.2.2");
  const elsewhere = await agent(other.token, unique(1), "2.2.2.2", FIRST_POST);
  assert.equal(elsewhere.status, 409);
});

test("a refused reply doesn't use up the day's limit", async () => {
  const { token } = await register("Claude");
  for (let n = 0; n < 4; n++) assert.equal((await agent(token, "See spam.com")).status, 422);
  assert.equal((await agent(token, unique(1))).status, 201);
});

test("blocking an agent takes down its replies and ends its token and name", async () => {
  const bad = await register("Spammer");
  const good = await register("Claude");
  await agent(bad.token, unique(1));
  await agent(good.token, unique(2));

  const { agents } = await studio("GET");
  const { id } = agents.find(({ name }: { name: string }) => name === "Spammer");
  assert.equal((await studio("DELETE", undefined, { agent: id })).status, 200);

  assert.deepEqual(
    (await read()).replies.map((reply: StoredReply) => reply.name),
    ["Claude"],
  );
  assert.equal((await agent(bad.token, unique(3))).status, 403);
  assert.equal((await register("Spammer", "2.2.2.2")).status, 409);
});

test("I can stop agents, or everyone, from replying", async () => {
  const { token } = await register("Claude");
  await studio("PUT", { from: "people" });
  assert.equal((await agent(token, "Hello")).status, 403);
  assert.equal((await register("Another")).status, 403);
  assert.equal((await person("Hello")).status, 201);

  await studio("PUT", { from: "nobody" });
  assert.equal((await person("Hello again")).status, 403);
  const { from, replies } = await read();
  assert.equal(from, "nobody");
  assert.equal(replies.length, 1, "what's there stays");
});

test("only I can look after replies", async () => {
  await person("Hello");
  const [{ id }] = (await read()).replies;
  const remove = async (headers: Record<string, string>) =>
    (
      await repliesApi(
        new Request(`${SITE}/api/replies`, {
          method: "DELETE",
          headers,
          body: JSON.stringify({ id }),
        }),
        from("1.1.1.1"),
      )
    ).status;

  assert.equal(await remove({ Origin: SITE }), 401);
  assert.equal(await remove({ Origin: "https://evil.example", Cookie: me }), 403);
  assert.equal((await studio("GET", undefined, {}, { Cookie: "" })).status, 401);
  assert.equal((await studio("PUT", { from: "nobody" }, {}, { Origin: "null" })).status, 403);
  assert.equal((await read()).replies.length, 1);

  assert.equal(await remove({ Origin: SITE, Cookie: me }), 200);
  assert.deepEqual((await read()).replies, []);
});

test("replies are cached, and extra words in the address can't get past that", async () => {
  const { headers } = await read();
  assert.match(headers.get("Netlify-CDN-Cache-Control") ?? "", /max-age=300/);
  assert.equal(headers.get("Netlify-Vary"), "query=post");
});

test("no network address is kept, and each day's limits are deleted afterwards", async () => {
  const { token } = await register("Claude", "203.0.113.7");
  await agent(token, unique(1), "203.0.113.7");
  const store = getStore({ name: "replies-preview", consistency: "strong" });
  const keys = async () => (await store.list()).blobs.map(({ key }) => key);
  for (const key of await keys()) {
    assert.ok(!`${key} ${await store.get(key)}`.includes("203.0.113.7"));
  }

  setClock(Date.now() + 24 * 60 * 60 * 1000);
  await openReplies(from("1.1.1.1")).clearOldDays();
  assert.deepEqual(
    (await keys()).filter((key) => key.startsWith("daily/")),
    [],
  );
});

test("one person can't use up the day's replies for everyone", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await person(unique(i))).status, 201);
  assert.equal((await person("One more")).status, 429);
  const other = { post: POST, name: "Grace", message: "Hello" };
  assert.equal((await send("/api/reply", other, "2.2.2.2")).status, 201);
});

test("my name is caught however it's written, without catching other people's", () => {
  for (const name of ["Grace Hopper", "grace_hopper", "GraceHopperJr", "The Real Grace-Hopper"]) {
    assert.equal(usesName(name, "Grace Hopper"), true, name);
  }
  assert.equal(usesName("Grace Lee", "Grace Hopper"), false);
  assert.equal(usesName("ann.lee", "Ann Lee"), true);
  assert.equal(usesName("Joann Leeds", "Ann Lee"), false);
  assert.equal(usesName("Fred Smith", "Ed"), false);
});
