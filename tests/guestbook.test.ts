/**
 * Runs the guestbook functions against a local copy of Netlify Blobs, so the
 * tests cover real reads and writes without touching the live site.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BlobsServer } from "@netlify/blobs/server";
import type { Context } from "@netlify/functions";
import guestbook from "../netlify/functions/guestbook.mts";
import signGuestbook from "../netlify/functions/guestbook-sign.mts";

const PASSWORD = "only-used-in-tests";
const context = { deploy: { context: "deploy-preview" } } as Context;

let directory: string;
let server: BlobsServer;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "guestbook-"));
  server = new BlobsServer({ directory, token: "test" });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  const settings = { edgeURL: url, uncachedEdgeURL: url, siteID: "test", token: "test" };
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify(settings)).toString("base64");
  process.env.GUESTBOOK_KEY = PASSWORD;
});

afterEach(async () => {
  await server.stop();
  await rm(directory, { recursive: true });
});

async function sign(note: object, contentType = "application/json") {
  const request = new Request("http://localhost/api/guestbook/sign", {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: JSON.stringify(note),
  });
  return (await signGuestbook(request, context)).status;
}

async function readNotes() {
  const response = await guestbook(new Request("http://localhost/api/guestbook"), context);
  return (await response.json()).notes;
}

async function remove(id: string, password: string) {
  const request = new Request("http://localhost/api/guestbook", {
    method: "DELETE",
    headers: { Authorization: `Bearer ${password}` },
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

  assert.equal(await remove(note.id, ""), 401);
  assert.equal(await remove(note.id, "wrong"), 401);
  assert.equal((await readNotes()).length, 1);

  assert.equal(await remove(note.id, PASSWORD), 200);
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
  assert.equal(await sign({ name: "Ada", message: "Hi" }, "text/plain"), 400);
  assert.deepEqual(await readNotes(), []);
});

test("the guestbook stops taking notes after 50 in a day", async () => {
  for (let i = 0; i < 50; i++) assert.equal(await sign({ name: "Ada", message: `Note ${i}` }), 201);
  assert.equal(await sign({ name: "Ada", message: "One more" }), 503);
});
