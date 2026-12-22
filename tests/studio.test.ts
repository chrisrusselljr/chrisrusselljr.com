/**
 * Runs the studio's functions against a local copy of Netlify Blobs. Most of these
 * check what must never happen: strangers writing, and drafts being readable.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BlobsServer } from "@netlify/blobs/server";
import type { Context } from "@netlify/functions";
import mcp from "../netlify/functions/mcp.mts";
import media from "../netlify/functions/media.mts";
import oauth from "../netlify/functions/oauth.mts";
import connections from "../netlify/functions/studio-connections.mts";
import posts from "../netlify/functions/studio-posts.mts";
import { renderMarkdown } from "../netlify/lib/markdown.ts";
import { openBlog } from "../netlify/lib/posts.ts";
import { session } from "../netlify/lib/session.ts";
import { openStore } from "../netlify/lib/store.ts";

const ORIGIN = "https://site.test";
const PASSWORD = "only-used-in-these-tests";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const READY = { title: "Hi", slug: "hi", description: "A post.", body: "Hello." };

type Handler = (request: Request, context: Context) => Promise<Response>;

/** The parts of Netlify's context that the functions read. */
const contextFor = (params = {}, deploy = "deploy-preview") =>
  ({ deploy: { context: deploy }, params }) as unknown as Context;

let directory: string;
let server: BlobsServer;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "studio-"));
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

interface Call {
  params?: object;
  body?: object | BodyInit;
  cookie?: string;
  origin?: string;
  token?: string;
  deploy?: string;
}

async function call(handler: Handler, method: string, path: string, options: Call = {}) {
  const { params, body, cookie = "", origin = ORIGIN, token, deploy } = options;
  const isPlain = body && Object.getPrototypeOf(body) === Object.prototype;
  const request = new Request(ORIGIN + path, {
    method,
    headers: {
      cookie,
      origin,
      accept: "application/json, text/event-stream",
      ...(isPlain && { "content-type": "application/json" }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: isPlain ? JSON.stringify(body) : (body as BodyInit),
  });
  const response = await handler(request, contextFor(params, deploy));
  const text = await response.clone().text();
  const data = response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
  return { status: response.status, headers: response.headers, data };
}

async function signIn() {
  const { headers } = await call(session, "POST", "/", { body: { password: PASSWORD } });
  return headers.get("set-cookie")!.split(";")[0];
}

/** Saves a draft that's ready to publish. */
async function draft(cookie: string, changes: object = READY) {
  const { data } = await call(posts, "POST", "/", { cookie });
  const params = { id: data.post.id };
  const body = { version: data.version, changes };
  return (await call(posts, "PUT", "/", { cookie, params, body })).data;
}

function act(cookie: string, saved: { post: { id: string }; version: string }, action: string) {
  const params = { id: saved.post.id, action };
  return call(posts, "POST", "/", { cookie, params, body: { version: saved.version } });
}

/** Goes through the same steps Claude does, and returns its tokens. */
async function connect(cookie: string, canPublish = true) {
  const verifier = randomBytes(32).toString("base64url");
  const body = {
    response_type: "code",
    redirect_uri: CALLBACK,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state: "abc",
    canPublish,
  };
  const { data } = await call(connections, "POST", "/", { cookie, body });
  const url = new URL(data.url);
  assert.equal(url.searchParams.get("state"), "abc");
  const form = {
    grant_type: "authorization_code",
    code: url.searchParams.get("code")!,
    redirect_uri: CALLBACK,
    code_verifier: verifier,
  };
  return { form, trade: (changes = {}) => trade({ ...form, ...changes }) };
}

const trade = (form: Record<string, string>) =>
  call(oauth, "POST", "/oauth/token", { body: new URLSearchParams(form) });

async function useTool(token: string, name: string, args: object = {}) {
  const body = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  };
  const { status, data } = await call(mcp, "POST", "/mcp", { token, body });
  assert.equal(status, 200);
  const text = data.result.content[0].text;
  return { failed: data.result.isError === true, text, data: text[0] === "{" && JSON.parse(text) };
}

test("only the right password signs in", async () => {
  assert.equal((await call(session, "POST", "/", { body: { password: "nope" } })).status, 401);
  assert.equal((await call(session, "POST", "/", { body: {} })).status, 401);
  const { status, headers } = await call(session, "POST", "/", { body: { password: PASSWORD } });
  assert.equal(status, 200);
  assert.match(headers.get("set-cookie")!, /HttpOnly; Secure; SameSite=Lax/);
});

test("a missing or short password locks the studio", async () => {
  for (const key of ["", "short"]) {
    process.env.GUESTBOOK_KEY = key;
    assert.equal((await call(session, "POST", "/", { body: { password: key } })).status, 503);
  }
});

test("the studio needs a sign-in, and ignores other sites", async () => {
  const cookie = await signIn();
  for (const handler of [posts, connections]) {
    assert.equal((await call(handler, "GET", "/")).status, 401);
    assert.equal((await call(handler, "POST", "/", { cookie: "__Host-studio=a.b" })).status, 401);
    const origin = "https://evil.test";
    assert.equal((await call(handler, "POST", "/", { cookie, origin })).status, 403);
  }
});

test("a sign-in stops working when changed, reused on the live site, or after a new password", async () => {
  const cookie = await signIn();
  assert.equal((await call(posts, "GET", "/", { cookie })).status, 200);
  assert.equal((await call(posts, "GET", "/", { cookie: `${cookie}x` })).status, 401);
  assert.equal((await call(posts, "GET", "/", { cookie, deploy: "production" })).status, 401);
  process.env.GUESTBOOK_KEY = "a-completely-new-password";
  assert.equal((await call(posts, "GET", "/", { cookie })).status, 401);
});

test("a draft stays private until it's published, and again once it's unpublished", async () => {
  const cookie = await signIn();
  const blog = openBlog(contextFor());
  const saved = await draft(cookie);
  assert.deepEqual(await blog.list(), []);

  const { data: published } = await act(cookie, saved, "publish");
  assert.equal((await blog.get("hi"))?.body, "Hello.");

  const params = { id: saved.post.id };
  const body = { version: published.version, changes: { body: "Secret edit." } };
  const { data: edited } = await call(posts, "PUT", "/", { cookie, params, body });
  assert.equal(edited.edited, true);
  assert.equal((await blog.get("hi"))?.body, "Hello.");

  assert.equal((await act(cookie, edited, "unpublish")).status, 200);
  assert.deepEqual(await blog.list(), []);
});

test("saving over someone else's newer version is refused", async () => {
  const cookie = await signIn();
  const saved = await draft(cookie);
  const params = { id: saved.post.id };
  const save = (body: string) =>
    call(posts, "PUT", "/", {
      cookie,
      params,
      body: { version: saved.version, changes: { body } },
    });
  assert.equal((await save("Mine")).status, 200);
  assert.equal((await save("Theirs")).status, 409);
  assert.equal((await act(cookie, saved, "publish")).status, 409);
});

test("an earlier version can be brought back, and so can what it replaced", async () => {
  const cookie = await signIn();
  const token = (await (await connect(cookie)).trade()).data.access_token;
  const { post, version } = await draft(cookie);
  const params = { id: post.id };
  const history = async () =>
    (await call(posts, "GET", "/", { cookie, params: { ...params, action: "history" } })).data
      .copies;

  const note = "I shortened the start.";
  await useTool(token, "update_draft", { id: post.id, version, body: "Shorter.", note });
  const { data: theirs } = await call(posts, "GET", "/", { cookie, params });
  assert.deepEqual([theirs.post.editedBy, theirs.post.note], ["Claude", note]);

  const [mine] = await history();
  assert.equal(mine.editedBy, "Chris");
  const { data: restored } = await call(posts, "POST", "/", {
    cookie,
    params: { ...params, action: "restore" },
    body: { version: theirs.version, at: mine.at },
  });
  assert.equal(restored.post.body, READY.body);
  assert.equal((await history())[0].editedBy, "Claude");
});

test("Claude's note to me is never published", async () => {
  const cookie = await signIn();
  const saved = await draft(cookie, { ...READY, note: "Private" });
  assert.equal((await act(cookie, saved, "publish")).status, 200);
  const live = await openBlog(contextFor()).get(READY.slug);
  assert.equal(JSON.stringify(live).includes("Private"), false);
});

test("a post needs its details and an address of its own", async () => {
  const cookie = await signIn();
  assert.equal(
    (await act(cookie, await draft(cookie, { title: "Only this" }), "publish")).status,
    409,
  );
  const taken = await draft(cookie, { ...READY, slug: "empowerment" });
  assert.equal((await act(cookie, taken, "publish")).status, 409);
  await act(cookie, await draft(cookie), "publish");
  assert.equal((await act(cookie, await draft(cookie), "publish")).status, 409);
});

test("an image is private until a published post uses it", async () => {
  const cookie = await signIn();
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const upload = (body: BodyInit) =>
    call(media, "POST", "/api/studio/images?width=8&height=6", { cookie, body });
  assert.equal((await upload("<svg onload=alert(1)>")).status, 415);

  const { url } = (await upload(png)).data;
  const params = { name: url.slice("/media/".length) };
  assert.equal((await call(media, "GET", url, { params })).status, 404);
  assert.equal((await call(media, "GET", url, { params, cookie })).status, 200);

  const saved = await draft(cookie, { ...READY, body: `![A \\] bracket](${url} "Caption")` });
  const { data: published } = await act(cookie, saved, "publish");
  assert.equal((await call(media, "GET", url, { params })).status, 200);
  await act(cookie, published, "unpublish");
  assert.equal((await call(media, "GET", url, { params })).status, 404);
});

test("posts can't run code, and images get their size and caption", async () => {
  const html = await renderMarkdown(
    '<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n![Alt](/media/a-80x60.webp "Cap")',
  );
  assert.doesNotMatch(html, /script/);
  assert.match(html, /<figure><img[^>]+width="80" height="60"/);
  assert.match(html, /<figcaption>Cap<\/figcaption>/);
});

test("Claude can write, preview and publish once connected", async () => {
  const cookie = await signIn();
  const { trade } = await connect(cookie);
  const token = (await trade()).data.access_token;

  const { data: created } = await useTool(token, "create_draft", { title: "From Claude" });
  assert.equal(created.slug, "from-claude");
  assert.match(created.previewUrl, /^https:\/\/site\.test\/studio\/preview\//);
  const { id, version } = created;
  assert.equal((await useTool(token, "publish_post", { id, version })).failed, true);

  const { data: ready } = await useTool(token, "update_draft", { id, version, ...READY });
  const { data: live } = await useTool(token, "publish_post", { id, version: ready.version });
  assert.equal(live.publicUrl, "https://site.test/blog/hi/");
});

test("Claude can read the guestbook and delete a note", async () => {
  const note = { name: "Ada", message: "Hello!", createdAt: new Date().toISOString() };
  await openStore(contextFor()).add(note);
  const { trade } = await connect(await signIn());
  const token = (await trade()).data.access_token;

  const [found] = JSON.parse((await useTool(token, "list_guestbook_notes")).text);
  assert.equal(found.message, "Hello!");
  await useTool(token, "delete_guestbook_note", { id: found.id });
  // Asking twice has to say so, or Claude would tell me it deleted something it didn't.
  assert.equal((await useTool(token, "delete_guestbook_note", { id: found.id })).failed, true);
  assert.equal((await useTool(token, "delete_reply", { id: "no/such/reply" })).failed, true);
  assert.deepEqual(await openStore(contextFor()).list(10), []);
});

test("Claude can read the visitor numbers", async () => {
  const { trade } = await connect(await signIn(), false);
  const token = (await trade()).data.access_token;
  assert.equal((await useTool(token, "get_reader_stats")).data.views, 0);
  const path = "/blog/hi/";
  assert.deepEqual((await useTool(token, "get_reader_stats", { path })).data, { path, readers: 0 });
});

test("a connection for drafts only can't publish", async () => {
  const { trade } = await connect(await signIn(), false);
  const token = (await trade()).data.access_token;
  const { data } = await useTool(token, "create_draft", READY);
  const { id, version } = data;
  const { failed } = await useTool(token, "publish_post", { id, version });
  assert.equal(failed, true);
  assert.deepEqual(await openBlog(contextFor()).list(), []);
});

test("a code works once, and only for whoever asked for it", async () => {
  const cookie = await signIn();
  const { trade } = await connect(cookie);
  assert.equal((await trade({ code_verifier: "guess" })).status, 400);
  assert.equal((await trade({ redirect_uri: "http://localhost:1/callback" })).status, 400);
  assert.equal((await trade()).status, 200);
  assert.equal((await trade()).status, 400);
});

test("only Claude's own addresses can connect", async () => {
  const cookie = await signIn();
  for (const address of [
    "https://evil.test/api/mcp/auth_callback",
    "https://claude.ai.evil.test/api/mcp/auth_callback",
    "http://localhost:80@evil.test/callback",
  ]) {
    const register = await call(oauth, "POST", "/oauth/register", {
      body: { redirect_uris: [address] },
    });
    assert.equal(register.status, 400);
    const body = {
      response_type: "code",
      redirect_uri: address,
      code_challenge: "a".repeat(43),
      code_challenge_method: "S256",
      canPublish: true,
    };
    assert.equal((await call(connections, "POST", "/", { cookie, body })).status, 400);
  }
});

test("Claude's tokens renew, and stop working once disconnected", async () => {
  const cookie = await signIn();
  const { trade: start } = await connect(cookie);
  const first = (await start()).data;
  const renew = (refresh_token: string) => trade({ grant_type: "refresh_token", refresh_token });

  const second = (await renew(first.refresh_token)).data;
  const third = (await renew(second.refresh_token)).data;
  assert.equal((await renew(first.refresh_token)).status, 400);
  assert.equal((await renew(third.access_token)).status, 400);

  const { data } = await call(connections, "GET", "/", { cookie });
  assert.equal("refresh" in data.connections[0], false);
  const params = { id: data.connections[0].id };
  await call(connections, "DELETE", "/", { cookie, params });
  const { status, headers } = await call(mcp, "POST", "/mcp", { token: third.access_token });
  assert.equal(status, 401);
  assert.match(headers.get("www-authenticate")!, /oauth-protected-resource"$/);
  assert.equal((await renew(third.refresh_token)).status, 400);
});
