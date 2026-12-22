/**
 * Runs the guestbook and message functions against a local copy of Netlify Blobs, so the
 * tests cover real reads and writes without touching the live site. Emails are caught.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import { BlobsServer } from "@netlify/blobs/server";
import type { Context } from "@netlify/functions";
import guestbook from "../netlify/functions/guestbook.mts";
import submit from "../netlify/functions/submit.mts";
import { session } from "../netlify/lib/session.ts";
import { openStore } from "../netlify/lib/store.ts";
import { sendMessage } from "../netlify/lib/submissions.ts";

const PASSWORD = "only-ever-used-in-these-tests";
const SITE = "http://localhost";
/** What Netlify says about a request, as seen from one network address. */
const from = (ip: string) => ({ deploy: { context: "deploy-preview" }, ip }) as Context;
const context = from("1.1.1.1");
const crowd = (person: number) => `2.2.2.${person}`;

let directory: string;
let emails: { to: string; subject: string; text: string; reply_to?: string }[];
let emailWorks: boolean;
let server: BlobsServer;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "guestbook-"));
  server = new BlobsServer({ directory, token: "test" });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  const settings = { edgeURL: url, uncachedEdgeURL: url, siteID: "test", token: "test" };
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify(settings)).toString("base64");
  process.env.GUESTBOOK_KEY = PASSWORD;
  process.env.RESEND_API_KEY = "test";

  emails = [];
  emailWorks = true;
  mock.method(console, "warn", () => {}); // There's no cache to clear here.
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (!String(url).startsWith("https://api.resend.com/")) return realFetch(url, options);
    emails.push(JSON.parse(String(options?.body)));
    return new Response("{}", { status: emailWorks ? 200 : 500 });
  });
});

afterEach(async () => {
  mock.timers.reset();
  mock.restoreAll();
  await server.stop();
  await rm(directory, { recursive: true });
});

async function post(
  path: string,
  body: object,
  { ip = "1.1.1.1", contentType = "application/json" } = {},
) {
  const request = new Request(SITE + path, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: JSON.stringify(body),
  });
  return (await submit(request, from(ip))).status;
}

const sign = (note: object, ip?: string) => post("/api/guestbook/sign", note, { ip });
const message = (details: object, ip?: string) =>
  post(
    "/api/message",
    { name: "Ada", email: "ada@example.com", message: "Hello!", ...details },
    { ip },
  );

async function readNotes() {
  const response = await guestbook(new Request(`${SITE}/api/guestbook`), context);
  return (await response.json()).notes;
}

async function signIn(password: string) {
  const request = new Request(`${SITE}/api/studio/session`, {
    method: "POST",
    headers: { Origin: SITE },
    body: JSON.stringify({ password }),
  });
  return (await session(request, context)).headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function remove(id: string, cookie: string, origin = SITE) {
  const request = new Request(`${SITE}/api/guestbook`, {
    method: "DELETE",
    headers: { Cookie: cookie, Origin: origin },
    body: JSON.stringify({ id }),
  });
  return (await guestbook(request, context)).status;
}

test("a note shows right away, newest first", async () => {
  assert.equal(await sign({ name: "Ada", message: "Hello!" }), 201);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(await sign({ name: "Grace", message: "Nice site." }), 201);

  const names = (await readNotes()).map((note: { name: string }) => note.name);
  assert.deepEqual(names, ["Grace", "Ada"]);
});

test("only the owner can delete a note", async () => {
  await sign({ name: "Ada", message: "Hello!" });
  const [note] = await readNotes();

  assert.equal(await signIn("wrong"), "");
  for (const cookie of ["", "__Host-studio=made.up"]) {
    assert.equal(await remove(note.id, cookie), 401);
  }

  const cookie = await signIn(PASSWORD);
  assert.equal(await remove(note.id, cookie, "https://elsewhere.example"), 403);
  assert.equal((await readNotes()).length, 1);

  assert.equal(await remove(note.id, cookie), 200);
  assert.deepEqual(await readNotes(), []);
});

test("the notes come from Netlify's cache, whatever follows the address", async () => {
  const { headers } = await guestbook(new Request(`${SITE}/api/guestbook?1`), context);
  assert.match(headers.get("Netlify-CDN-Cache-Control")!, /public.*max-age/);
  assert.equal(headers.get("Netlify-Vary"), "query=none");
  assert.equal(headers.get("Netlify-Cache-Tag"), "guestbook");
});

test("an oversized request is dropped before anything reads it", async () => {
  assert.equal(await sign({ name: "Ada", message: "Hi", extra: "x".repeat(20_000) }), 400);
  assert.deepEqual(await readNotes(), []);
});

test("blank and overlong notes are turned away", async () => {
  assert.equal(await sign({ name: " ", message: "Hi" }), 400);
  assert.equal(await sign({ name: "Ada", message: "\u200B" }), 400);
  assert.equal(await sign({ name: "Ada", message: "x".repeat(501) }), 400);
  assert.deepEqual(await readNotes(), []);
});

test("links and profanity are turned away, in the name too", async () => {
  const blocked = [
    "Visit https://spam.example",
    "cheap-pills.com",
    "Write to me@spam.net",
    "sh1t",
    "s h i t",
    "s\u200Bhit",
  ];
  for (const text of blocked) {
    assert.equal(await sign({ name: "Ada", message: text }), 422, text);
    assert.equal(await sign({ name: text, message: "Hi" }), 422, text);
  }
  assert.deepEqual(await readNotes(), []);
});

test("ordinary notes aren't mistaken for spam or profanity", async () => {
  const fine = [
    "I grew up in Scunthorpe and passed my class assessment.",
    "Node.js, e.g. version 24.5, is great... right?",
    "Dr. Fukuda says hi 👩‍🚀",
    "I'm a buyer too. A B C, easy as 1 2 3!",
  ];
  for (const message of fine) assert.equal(await sign({ name: "Ada", message }), 201, message);
});

test("a filled-in trap field looks successful but saves nothing", async () => {
  assert.equal(await sign({ name: "Bot", message: "Hi", website: "x" }), 201);
  assert.deepEqual(await readNotes(), []);
});

test("other sites can't post on a visitor's behalf", async () => {
  const note = { name: "Ada", message: "Hi" };
  assert.equal(await post("/api/guestbook/sign", note, { contentType: "text/plain" }), 400);
  assert.deepEqual(await readNotes(), []);
});

test("one visitor can't use up the day's notes for everyone", async () => {
  const note = { name: "Ada", message: "Hi" };
  for (let i = 0; i < 5; i++) assert.equal(await sign(note, "2001:db8:1:2::1"), 201);
  assert.equal(await sign(note, "2001:db8:1:2::1"), 429);
  assert.equal(await sign(note, "2001:db8:1:2:ffff::9"), 429, "another address in one home");
  assert.equal(await sign(note, "2001:db8:1:3::1"), 201, "somebody else");
});

test("a crowd can leave 50 notes a day and no more", async () => {
  for (let i = 0; i < 50; i++) {
    assert.equal(await sign({ name: "Ada", message: `Note ${i}` }, crowd(i)), 201);
  }
  assert.equal(await sign({ name: "Ada", message: "One more" }, crowd(50)), 503);
  assert.ok(emails.length <= 50);
});

test("deleting spam doesn't make room for more of it", async () => {
  const note = { name: "Ada", message: "Hi" };
  for (let i = 0; i < 5; i++) await sign(note);
  const cookie = await signIn(PASSWORD);
  for (const { id } of await readNotes()) await remove(id, cookie);
  assert.equal(await sign(note), 429);
});

test("no address is kept, and each night the day's limits are deleted", async () => {
  await sign({ name: "Ada", message: "Hi" });
  const stored = () => getStore("guestbook-preview").list();
  assert.doesNotMatch(JSON.stringify(await stored()), /1\.1\.1\.1/);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + 24 * 60 * 60 * 1000 });
  await openStore(context).clearOldDays();
  mock.timers.reset();
  const keys = (await stored()).blobs.map(({ key }) => key.split("/")[0]);
  assert.deepEqual(keys, ["notes"]);
});

test("I'm emailed about each note, and a note still posts if that fails", async () => {
  await sign({ name: "Ada", message: "Hello!" });
  assert.equal(emails.length, 1);
  assert.match(emails[0].subject, /Guestbook note from Ada/);

  emailWorks = false;
  assert.equal(await sign({ name: "Grace", message: "Hi" }), 201);
  assert.equal((await readNotes()).length, 2);
});

test("a message is emailed to me, and I can reply to its sender", async () => {
  assert.equal(await message({ message: "Hello!\nSee https://example.com" }), 201);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].reply_to, "ada@example.com");
  assert.match(emails[0].text, /See https:\/\/example\.com/);
  assert.deepEqual(await readNotes(), []);
});

test("a message can say what sent it", async () => {
  const input = { name: "Ada", email: "ada@example.com", message: "Hi" };
  await sendMessage(input, context, "an AI agent");
  assert.match(emails[0].text, /Sent by an AI agent\.$/);
});

test("a message can't be sent to anyone else", async () => {
  await message({ to: "victim@example.com" });
  await message({ name: "Ada\r\nBcc: victim@example.com" });
  assert.equal(await message({ email: "a@example.com, victim@example.com" }), 400);
  assert.equal(await message({ email: "a@example.com\nBcc: victim@example.com" }), 400);

  assert.equal(emails.length, 2);
  assert.equal(new Set(emails.map((email) => email.to)).size, 1);
  for (const email of emails) assert.doesNotMatch(email.subject, /\n/);
});

test("the sender is told when a message doesn't go through", async () => {
  emailWorks = false;
  for (let i = 0; i < 6; i++) assert.equal(await message({}), 502);
  emailWorks = true;
  assert.equal(await message({}), 201, "failed ones didn't count");
});

test("bots, blanks and floods don't reach my inbox", async () => {
  assert.equal(await message({ website: "x" }), 201);
  assert.equal(await message({ message: " " }), 400);
  assert.equal(await message({ message: "x".repeat(3001) }), 400);
  assert.equal(emails.length, 0);

  for (let i = 0; i < 5; i++) assert.equal(await message({}), 201);
  assert.equal(await message({}), 429);
  for (let i = 5; i < 30; i++) assert.equal(await message({}, crowd(i)), 201);
  assert.equal(await message({}, crowd(30)), 503);
  assert.equal(emails.length, 30);
});
