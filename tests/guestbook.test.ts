/**
 * Runs the guestbook function against a local copy of Netlify Blobs, so the
 * tests cover real reads and writes without touching the live site.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { BlobsServer } from "@netlify/blobs/server";
import type { Context } from "@netlify/functions";
import guestbook from "../netlify/functions/guestbook.mts";

const PASSWORD = "only-used-in-tests";
const context = { deploy: { context: "deploy-preview" } } as Context;

let directory: string;
let server: BlobsServer;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "guestbook-"));
  server = new BlobsServer({ directory, token: "test" });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  const settings = { edgeURL: url, uncachedEdgeURL: url, siteID: "test", token: "test" };
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify(settings)).toString("base64");
  process.env.GUESTBOOK_KEY = PASSWORD;
});

after(async () => {
  await server.stop();
  await rm(directory, { recursive: true });
});

async function call(method: string, body?: object, { password = "", query = "" } = {}) {
  const request = new Request(`http://localhost/api/guestbook${query}`, {
    method,
    headers: password ? { Authorization: `Bearer ${password}` } : {},
    body: body && JSON.stringify(body),
  });
  const response = await guestbook(request, context);
  return { status: response.status, data: await response.json() };
}

const review = async () =>
  (await call("GET", undefined, { password: PASSWORD, query: "?review" })).data;

test("a note stays hidden until it is approved, and can be deleted", async () => {
  const note = { name: "Ada", message: "Hello!" };
  assert.equal((await call("POST", note)).status, 201);
  assert.deepEqual((await call("GET")).data.notes, []);

  const [pending] = (await review()).pending;
  assert.equal(pending.message, note.message);

  await call("PUT", { id: pending.id }, { password: PASSWORD });
  const [published] = (await call("GET")).data.notes;
  assert.equal(published.name, note.name);
  assert.deepEqual((await review()).pending, []);

  await call("DELETE", { id: pending.id }, { password: PASSWORD });
  assert.deepEqual((await call("GET")).data.notes, []);
});

test("blank, overlong and malformed notes are rejected", async () => {
  assert.equal((await call("POST", { name: " ", message: "Hi" })).status, 400);
  assert.equal((await call("POST", { name: "Ada", message: "x".repeat(501) })).status, 400);
  assert.equal((await call("POST")).status, 400);
});

test("a filled-in trap field looks successful but saves nothing", async () => {
  const response = await call("POST", { name: "Bot", message: "Spam", website: "spam.example" });
  assert.equal(response.status, 201);
  assert.deepEqual((await review()).pending, []);
});

test("reviewing notes needs the password", async () => {
  for (const password of ["", "wrong"]) {
    assert.equal((await call("GET", undefined, { password, query: "?review" })).status, 401);
    assert.equal((await call("PUT", { id: "x" }, { password })).status, 401);
    assert.equal((await call("DELETE", { id: "x" }, { password })).status, 401);
  }
});
