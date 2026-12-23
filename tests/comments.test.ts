/** Comments from everywhere and my answers, against a local store and stand-ins for the places. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { Context } from "@netlify/functions";
import studioComments from "../netlify/functions/studio-comments.mts";
import type { Person, Right } from "../netlify/lib/accounts/accounts.ts";
import { collectComments, toText } from "../netlify/lib/comments/collect.ts";
import { describeComments, KEPT_DAYS } from "../netlify/lib/comments/comments.ts";
import { buildServer } from "../netlify/lib/studio-tools/index.ts";
import { openReplies } from "../netlify/lib/visitors/replies.ts";
import { DOMAIN, GITHUB } from "../src/config.ts";
import { placeAt } from "../src/lib/places.ts";
import { PROJECTS } from "../src/projects.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { signInAs } from "./helpers/passkey.ts";
import { POST } from "./helpers/posts.ts";

const ORIGIN = "https://site.test";
const me = new URL(GITHUB).pathname.slice(1);
const repo = new URL(PROJECTS[0].repo).pathname.slice(1);
const context = {
  deploy: { context: "deploy-preview" },
  waitUntil: () => {},
} as unknown as Context;
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

let stopBlobs: () => Promise<void>;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = "only-used-in-these-tests";
});
afterEach(async () => {
  mock.restoreAll();
  delete process.env.GITHUB_STATS_TOKEN;
  await stopBlobs();
});

/** Answers for the places, by what an address contains. Everything else is the local store. */
function pretend(answers: Record<string, unknown>) {
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!/^https:\/\/(hn\.algolia|api\.github)\.com/.test(url)) return realFetch(input, init);
    asked.push(url);
    const found = Object.entries(answers).find(([part]) => url.includes(part));
    if (typeof found?.[1] === "number") return new Response("", { status: found[1] });
    return Response.json(found?.[1] ?? (url.includes("algolia") ? { hits: [] } : []));
  });
  return asked;
}

const said = (id: number, author: string | null, children: object[] = [], text = `Said ${id}`) => ({
  ...{ id, author, text, children },
  created_at: ago(1),
});
const story = { objectID: "1", title: "Show HN: Mine", url: `https://www.${DOMAIN}/projects/` };

const list = async () => (await describeComments(context)).comments;

async function studio(method: string, body?: object, role: "owner" | "admin" = "owner") {
  const request = new Request(`${ORIGIN}/api/studio/comments`, {
    method,
    headers: { origin: ORIGIN, cookie: await signInAs(role, context) },
    body: body && JSON.stringify(body),
  });
  return studioComments(request, context);
}

/** Uses a tool of my private server, as my own Claude or one that can only read. */
async function callMine(name: string, input = {}, can: Right[] = ["draft"]) {
  const person = { id: "owner", name: "Me", role: "owner", passkeys: [] } as unknown as Person;
  const [mine, its] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await buildServer(context, ORIGIN, { id: "x", person, app: "Claude", can }).connect(its);
  await client.connect(mine);
  const { content, isError } = await client.callTool({ name, arguments: input });
  await client.close();
  const [{ text }] = content as { text: string }[];
  return isError ? { error: text } : JSON.parse(text);
}

const onReddit = {
  url: "https://www.reddit.com/r/SideProject/comments/abc/mine/def/",
  author: "ada",
  text: "Does it work offline?",
  at: ago(2),
};

test("comments on Hacker News are found by my links, and my answers settle them", async () => {
  const lookalike = { ...story, objectID: "2", url: "https://lookalike.test/" };
  const asked = pretend({
    search_by_date: { hits: [story, lookalike] },
    "items/1": {
      ...said(1, "me"),
      children: [
        said(2, "ada", [said(3, "me")]),
        said(4, "bo", [said(5, "cy")]),
        said(6, null), // deleted, with an answer that isn't
      ],
    },
  });
  await collectComments(context);
  const comments = await list();
  assert.deepEqual(
    comments.filter(({ isDone }) => !isDone).map(({ author }) => author),
    ["bo", "cy"],
  );
  assert.deepEqual(
    comments
      .filter(({ isDone }) => isDone)
      .map(({ author }) => author)
      .sort(),
    ["ada", "me"],
  );
  assert.equal(comments[0].url, "https://news.ycombinator.com/item?id=4");
  assert.equal(comments[0].about, story.title);
  assert.ok(!asked.some((url) => url.includes("items/2")), "it doesn't link to me");
});

test("Hacker News's HTML becomes plain text", () => {
  const html =
    'It&#x27;s &lt;b&gt; <i>good</i>.<p>See <a href="https:&#x2F;&#x2F;a.test&#x2F;long" rel="nofollow">https:&#x2F;&#x2F;a.te...</a> &amp;lt;';
  assert.equal(toText(html), "It's <b> good.\n\nSee https://a.test/long &lt;");
});

test("issues and comments on GitHub arrive, without mine and without bots", async () => {
  const issue = (number: number, login: string, more = {}) => ({
    url: `https://api.github.com/repos/${repo}/issues/${number}`,
    html_url: `https://github.com/${repo}/issues/${number}`,
    title: `Issue ${number}`,
    state: "open",
    user: { login, type: "User" },
    body: null,
    created_at: ago(3),
    ...more,
  });
  const comment = (number: number, login: string, days: number, type = "User") => ({
    html_url: `https://github.com/${repo}/issues/${number}#issuecomment-${login}`,
    issue_url: `https://api.github.com/repos/${repo}/issues/${number}`,
    user: { login, type },
    body: `From ${login}`,
    created_at: ago(days),
  });
  pretend({
    [`${repo}/issues?`]: [
      issue(1, "ada"),
      issue(2, "bo", { state: "closed" }),
      issue(3, me),
      issue(4, "old", { created_at: ago(KEPT_DAYS + 1) }),
    ],
    [`${repo}/issues/comments`]: [
      comment(1, me, 2),
      comment(1, "cy", 1),
      comment(3, "helper[bot]", 1, "Bot"),
    ],
  });
  await collectComments(context);
  const comments = await list();
  const shown = comments.map(({ author, text, isDone }) => [author, text, isDone]);
  assert.deepEqual(shown[0], ["cy", "From cy", false]);
  assert.deepEqual(shown.slice(1).sort(), [
    ["ada", "Issue 1", true],
    ["bo", "Issue 2", true],
  ]);
});

test("a check that fails keeps what was there, and says so", async () => {
  mock.method(console, "error", () => {});
  pretend({ search_by_date: { hits: [story] }, "items/1": said(1, "me", [said(2, "ada")]) });
  await collectComments(context);
  mock.restoreAll();
  mock.method(console, "error", () => {});
  pretend({ search_by_date: 500, "api.github.com": 403 });
  await collectComments(context);
  const { comments, checks } = await describeComments(context);
  assert.equal(comments.length, 1);
  assert.match(checks["hacker-news"].problem!, /didn’t answer/);
  assert.match(checks.github.problem!, /too busy/);
  assert.ok(checks["hacker-news"].readAt);

  // Once it's deleted there, it's gone from here.
  mock.restoreAll();
  pretend({ search_by_date: { hits: [story] }, "items/1": said(1, "me") });
  await collectComments(context);
  assert.deepEqual(await list(), []);
  assert.equal((await describeComments(context)).checks["hacker-news"].problem, undefined);
});

test("a token that has run out doesn't stop GitHub's comments", async () => {
  process.env.GITHUB_STATS_TOKEN = "expired";
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("algolia")) return Response.json({ hits: [] });
    if (!url.startsWith("https://api.github.com")) return realFetch(input, init);
    const isSignedIn = new Headers(init?.headers).has("authorization");
    return isSignedIn ? new Response("", { status: 401 }) : Response.json([]);
  });
  await collectComments(context);
  assert.equal((await describeComments(context)).checks.github.problem, undefined);
});

test("my Claude adds a comment from Reddit and suggests a reply, which I can change", async () => {
  const { ids } = await callMine("add_comments", { comments: [onReddit, onReddit] });
  assert.equal(ids[0], ids[1]);
  const [id] = ids;
  const { savedAt } = await callMine("suggest_reply", { id, reply: "Yes.", note: "I checked." });
  const { comments } = await callMine("get_comments");
  assert.equal(comments.length, 1);
  assert.deepEqual(comments[0].answer, { reply: "Yes.", note: "I checked.", savedAt });
  assert.equal(comments[0].placeName, "r/SideProject");

  assert.equal((await studio("PUT", { id, reply: "Yes!", replaces: savedAt })).status, 200);
  const late = await callMine("suggest_reply", { id, reply: "Yes, it does.", replaces: savedAt });
  assert.match(late.error, /changed since/);
  await callMine("set_comment_done", { id, isDone: true });
  assert.deepEqual((await callMine("get_comments")).comments, []);
  const [done] = (await callMine("get_comments", { all: true })).comments;
  assert.deepEqual([done.isDone, done.answer.reply], [true, "Yes!"]);
  await callMine("add_comments", { comments: [{ ...onReddit, text: "Edited" }] });
  assert.deepEqual(
    (await list()).map(({ text, isDone }) => [text, isDone]),
    [["Edited", true]],
  );
});

test("pressing Done doesn't get in the way of a reply that's still being saved", async () => {
  const { ids } = await callMine("add_comments", { comments: [onReddit] });
  const [id] = ids;
  const { savedAt } = await callMine("suggest_reply", { id, reply: "Yes." });
  await callMine("set_comment_done", { id, isDone: true });
  assert.equal((await studio("PUT", { id, reply: "Yes!", replaces: savedAt })).status, 200);
  assert.deepEqual([(await list())[0].isDone, (await list())[0].answer?.reply], [true, "Yes!"]);
});

test("where AI-written replies aren't allowed, my Claude can only leave a note", async () => {
  const comments = [
    "producthunt.com/products/mine#comment-1",
    "reddit.com/r/LocalLLaMA/comments/a",
  ];
  const urls = comments.map((address) => `https://www.${address}`);
  const { ids } = await callMine("add_comments", {
    comments: urls.map((url) => ({ ...onReddit, url })),
  });
  for (const id of ids) {
    assert.match((await callMine("suggest_reply", { id, reply: "Hi" })).error, /doesn't allow AI/);
    assert.ok((await callMine("suggest_reply", { id, note: "It's free." })).savedAt);
  }
  const [{ id, answer }] = await list();
  const mine = { id, reply: "In my words.", replaces: answer!.savedAt };
  assert.equal((await studio("PUT", mine)).status, 200);
});

test("only a comment at a place I know can be added, and only by an app that may write", async () => {
  const add = async (url: string, can?: Right[]) =>
    (await callMine("add_comments", { comments: [{ ...onReddit, url }] }, can)).error;
  assert.match(await add("https://example.com/a"), /isn't at a place/);
  assert.match(await add("https://notreddit.com/r/a"), /isn't at a place/);
  assert.match(await add("https://news.ycombinator.com/item?id=1"), /arrive by themselves/);
  assert.match(await add(onReddit.url, []), /not found/i);
  assert.match((await callMine("suggest_reply", { id: "nope", reply: "Hi" })).error, /isn't here/);
});

test("a reply under my post waits until I answer it, from the same page", async () => {
  const replies = openReplies(context);
  const words = { name: "Ada", message: "Nice post.", kind: "person" as const };
  const { id } = await replies.add(POST, { ...words, createdAt: ago(1) });
  const [waiting] = await list();
  assert.deepEqual([waiting.place, waiting.url], ["site", `/blog/${POST}/#replies`]);
  assert.equal((await studio("POST", { id, message: "" })).status, 400);
  assert.equal((await studio("POST", { id, message: "Thank you." })).status, 200);
  assert.equal((await list())[0].isDone, true);
  const [, mine] = await replies.listFor(POST);
  assert.deepEqual([mine.message, mine.kind], ["Thank you.", "author"]);
});

test("only I can see them or answer", async () => {
  for (const [method, body] of [
    ["GET"],
    ["PUT", { id: "a", isDone: true }],
    ["POST", { check: true }],
  ] as [string, object?][]) {
    assert.equal((await studio(method, body, "admin")).status, 403);
  }
});

test("an address belongs to its own subreddit first, and then to Reddit", () => {
  const at = (address: string) => placeAt(`https://${address}`)?.id;
  assert.equal(at("old.reddit.com/r/localllama/comments/a"), "r-localllama");
  assert.equal(at("www.reddit.com/r/LocalLLM/comments/a"), "r-localllm");
  assert.equal(at("www.reddit.com/r/local/comments/a"), "reddit");
  assert.equal(at("www.youtube.com/watch?v=a&lc=b"), "youtube");
  assert.equal(at("example.com/r/LocalLLM/"), undefined);
});
