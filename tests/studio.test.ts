/**
 * Runs the studio's functions against a local copy of Netlify Blobs. Most of these
 * check what must never happen: strangers writing, and drafts being readable.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import { crc32 } from "node:zlib";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { MarkdownManager } from "@tiptap/markdown";
import sharp from "sharp";
import { OWNER } from "../src/config.ts";
import { PROJECTS } from "../src/projects.ts";
import { FORMATS } from "../src/studio/formats.ts";
import closeStats from "../netlify/functions/close-stats.mts";
import mcp from "../netlify/functions/mcp.mts";
import media from "../netlify/functions/media.mts";
import oauth from "../netlify/functions/oauth.mts";
import pictures from "../netlify/functions/pictures.mts";
import connections from "../netlify/functions/studio-connections.mts";
import posts from "../netlify/functions/studio-posts.mts";
import upload from "../netlify/functions/upload.mts";
import { session } from "../netlify/lib/accounts/session.ts";
import { compareText, countChanges } from "../netlify/lib/posts/changes.ts";
import { isAnimated } from "../netlify/lib/posts/images.ts";
import { renderMarkdown } from "../netlify/lib/posts/markdown.ts";
import { findHeading } from "../netlify/lib/posts/pictures.ts";
import { openBlobs, openBlog } from "../netlify/lib/posts/posts.ts";
import { imageMarkdown, saveImage } from "../netlify/lib/posts/save-image.ts";
import { openTrash } from "../netlify/lib/storage/trash.ts";
import { REPLY_AS_OWNER } from "../netlify/lib/studio-tools/visitors.ts";
import { openGuestbook } from "../netlify/lib/visitors/guestbook.ts";
import { openReplies } from "../netlify/lib/visitors/replies.ts";
import { findThread } from "../netlify/lib/visitors/send-reply.ts";
import { startBlobs } from "./blobs.ts";
import { signInAs } from "./passkey.ts";
import { POST } from "./posts.ts";

const ORIGIN = "https://site.test";
const PASSWORD = "only-used-in-these-tests";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const READY = { title: "Hi", slug: "hi", description: "A post.", body: "Hello." };

type Handler = (request: Request, context: Context) => Promise<Response>;

/** The parts of Netlify's context that the functions read. */
const contextFor = (params = {}, deploy = "deploy-preview") =>
  ({ deploy: { context: deploy }, params }) as unknown as Context;

let stopBlobs: () => Promise<void>;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = PASSWORD;
});

afterEach(async () => {
  mock.restoreAll();
  await stopBlobs();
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

const signIn = () => signInAs("owner", contextFor());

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
    can: canPublish ? ["draft", "publish", "moderate"] : ["draft"],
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
  return {
    failed: data.result.isError === true,
    text,
    data: text?.[0] === "{" && JSON.parse(text),
  };
}

/** Connects Claude, and returns a function that uses its tools. */
async function claude(canPublish = true) {
  const { trade } = await connect(await signIn(), canPublish);
  const token = (await trade()).data.access_token;
  return (name: string, args: object = {}) => useTool(token, name, args);
}

/** Approves a post for Claude to publish later, as I would, and returns the version that apps can publish. */
async function approve(id: string): Promise<string> {
  const cookie = await signIn();
  const { data } = await call(posts, "GET", "/", { cookie, params: { id } });
  const { status, data: approved } = await act(cookie, data, "approve");
  assert.equal(status, 200, approved.error);
  return approved.version;
}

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

test("an agent that guesses my private server is sent to the public one", async () => {
  const { status, headers, data } = await call(mcp, "POST", "/mcp", { body: {} });
  assert.equal(status, 401);
  assert.ok(data.error.includes(`${ORIGIN}/agents/mcp`), data.error);
  assert.match(headers.get("www-authenticate")!, /resource_metadata=/, "my own apps need this");
});

test("a sign-in stops working when changed or reused on the live site", async () => {
  const cookie = await signIn();
  assert.equal((await call(posts, "GET", "/", { cookie })).status, 200);
  assert.equal((await call(posts, "GET", "/", { cookie: `${cookie}x` })).status, 401);
  assert.equal((await call(posts, "GET", "/", { cookie, deploy: "production" })).status, 401);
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
  assert.deepEqual([edited.changes, edited.needsYou], [1, true]);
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
  assert.equal(mine.editedBy, OWNER);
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
  const taken = await draft(cookie, { ...READY, slug: POST });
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
  assert.equal(ready.id, id);
  const approved = await approve(id);
  const { data: live } = await useTool(token, "publish_post", { id, version: approved });
  assert.equal(live.publicUrl, "https://site.test/blog/hi/");
});

test("Claude can read the guestbook and delete a note", async () => {
  const note = { name: "Ada", message: "Hello!", createdAt: new Date().toISOString() };
  await openGuestbook(contextFor()).add(note);
  const { trade } = await connect(await signIn());
  const token = (await trade()).data.access_token;

  const [found] = JSON.parse((await useTool(token, "list_guestbook_notes")).text);
  assert.equal(found.message, "Hello!");
  await useTool(token, "delete_guestbook_note", { id: found.id });
  // Asking twice has to say so, or Claude would tell me it deleted something it didn't.
  assert.equal((await useTool(token, "delete_guestbook_note", { id: found.id })).failed, true);
  assert.equal((await useTool(token, "delete_reply", { id: "no/such/reply" })).failed, true);
  assert.deepEqual(await openGuestbook(contextFor()).list(10), []);
});

test("Claude can bring back an earlier version, or a draft it deleted", async () => {
  const use = await claude(false);
  const { data: first } = await use("create_draft", READY);
  const { id } = first;
  const { data: second } = await use("update_draft", {
    id,
    version: first.version,
    body: "Worse.",
  });
  // A copy is only kept every ten minutes, or when someone else takes over.
  const cookie = await signIn();
  const changes = { body: "I was here." };
  const params = { id };
  await call(posts, "PUT", "/", { cookie, params, body: { version: second.version, changes } });

  const [copy] = JSON.parse((await use("list_versions", { id })).text);
  assert.equal(copy.editedBy, "Claude");
  assert.equal((await use("list_versions", { id, at: copy.at })).data.body, "Worse.");
  const stale = await use("restore_version", { id, version: first.version, at: copy.at });
  assert.equal(stale.failed, true);
  const { version } = (await use("get_post", { id })).data;
  const { data: restored } = await use("restore_version", { id, version, at: copy.at });
  assert.equal(restored.body, "Worse.");

  await use("delete_draft", { id });
  assert.equal((await use("get_post", { id })).failed, true);
  const [deleted] = JSON.parse((await use("list_deleted", { kind: "draft" })).text);
  assert.equal(deleted.title, READY.title);
  const { data: back } = await use("restore_deleted", { kind: "draft", id: deleted.id });
  assert.equal(back.restored, id);
  assert.equal((await use("get_post", { id })).data.body, "Worse.");
  assert.equal(JSON.parse((await use("list_versions", { id })).text).length, 2);
  assert.equal((await use("restore_deleted", { kind: "draft", id: deleted.id })).failed, true);
});

test("an edit saved while a draft is being deleted is in the copy that's kept", async () => {
  const drafts = getStore({ name: "trash-race", consistency: "strong" });
  await drafts.setJSON("drafts/a", { body: "Before" });
  const edited = Object.assign(Object.create(drafts), {
    // The edit lands just as the copy is written.
    async set(key: string, value: string) {
      await drafts.set(key, value);
      if ((await drafts.get("drafts/a", { type: "text" }))?.includes("Before")) {
        await drafts.setJSON("drafts/a", { body: "After" });
      }
    },
    get: drafts.get.bind(drafts),
    delete: drafts.delete.bind(drafts),
    list: drafts.list.bind(drafts),
  });
  const trash = openTrash(edited, "drafts/");
  assert.equal(await trash.moveIn("drafts/a"), true);
  assert.deepEqual(
    (await trash.list()).map(({ entry }) => entry),
    [{ body: "After" }],
  );
  assert.equal(await drafts.get("drafts/a"), null);
});

test("a published post can't be deleted, and a deleted one is gone for good after 30 days", async (t) => {
  const use = await claude();
  const { data: live } = await use("create_draft", READY);
  await use("publish_post", { id: live.id, version: await approve(live.id) });
  assert.equal((await use("delete_draft", { id: live.id })).failed, true);

  const { data } = await use("create_draft", { title: "Old" });
  await use("delete_draft", { id: data.id });
  const night = () => closeStats(new Request(ORIGIN), contextFor());
  const deleted = async () =>
    JSON.parse((await use("list_deleted", { kind: "draft" })).text).length;
  await night();
  assert.equal(await deleted(), 1);

  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 31 * 24 * 60 * 60 * 1000 });
  await night();
  t.mock.timers.reset();
  assert.equal(await deleted(), 0);
});

test("Claude can look after replies: answer, block an agent, undo it, and close them", async () => {
  const use = await claude();
  const store = openReplies(contextFor());
  const list = async () => (await use("list_replies")).data;
  const answer = { post: `${ORIGIN}/blog/${POST}/`, message: "Thanks for reading." };
  assert.equal((await use(REPLY_AS_OWNER, answer)).data.kind, "author");
  assert.match((await use(REPLY_AS_OWNER, { ...answer, post: "nope" })).text, /no such post/);

  const agent = (await store.findAgent((await store.addAgent("Bot"))!))!.id;
  const createdAt = new Date().toISOString();
  await store.add(POST, { name: "Bot", message: "Hi", createdAt, kind: "agent", agent });
  assert.equal((await list()).agents[0].name, "Bot");
  await use("set_agent_blocked", { agent, blocked: true });
  assert.equal((await list()).replies.length, 1);
  assert.equal((await list()).agents[0].blocked, true);

  await use("set_agent_blocked", { agent, blocked: false });
  const [deleted] = JSON.parse((await use("list_deleted", { kind: "reply" })).text);
  await use("restore_deleted", { kind: "reply", id: deleted.id });
  assert.equal((await list()).replies.length, 2);
  assert.equal((await list()).agents[0].blocked, false);
  assert.equal((await use("set_agent_blocked", { agent: "nobody", blocked: true })).failed, true);

  await use("set_who_may_reply", { from: "nobody" });
  assert.equal((await list()).from, "nobody");
});

test("a deleted note leaves the site, and only a connection that can publish brings it back", async () => {
  const createdAt = new Date().toISOString();
  const { id } = await openGuestbook(contextFor()).add({
    name: "Ada",
    message: "Hello!",
    createdAt,
  });
  await openGuestbook(contextFor()).keepAddress(id, "ada@example.com");
  const use = await claude();
  await use("delete_guestbook_note", { id });
  assert.deepEqual(await openGuestbook(contextFor()).list(10), []);

  const [deleted] = JSON.parse((await use("list_deleted", { kind: "note" })).text);
  const input = { kind: "note", id: deleted.id };
  assert.equal((await (await claude(false))("restore_deleted", input)).failed, true);
  // One kind's id must not open another's, or a drafts-only connection could publish with it.
  assert.equal((await use("restore_deleted", { ...input, kind: "reply" })).failed, true);
  await use("restore_deleted", input);
  assert.equal((await openGuestbook(contextFor()).list(10))[0].id, id);
  // The privacy page says an address goes when its note does, so it never comes back.
  assert.deepEqual(await openGuestbook(contextFor()).listAddresses(), []);
});

test("a preview link opens one draft's images, until Claude is disconnected", async () => {
  const cookie = await signIn();
  const use = await claude(false);
  const link = (await use("get_upload_link")).data.url;
  const photo = await sharp({
    create: { width: 3000, height: 1500, channels: 3, background: "red" },
  })
    .withExif({ IFD3: { GPSLatitude: "51/1 30/1 0/1" } })
    .jpeg()
    .toBuffer();
  assert.ok((await sharp(photo).metadata()).exif, "the photo says where it was taken");

  const send = (body: BodyInit, url = link) =>
    call(upload, "POST", url.slice(ORIGIN.length), { body, origin: "" });
  const { status, data } = await send(new Uint8Array(photo));
  assert.equal(status, 201);
  assert.match(data.url, /-2000x1000\.webp$/);
  assert.equal((await send("<svg onload=alert(1)>")).status, 409);
  assert.equal((await send("\x89PNG but not really")).status, 409);
  const [body] = link.split("pass=")[1].split(".");
  for (const madeUp of ["x", "a.b", `${body}.${body}`]) {
    const url = `${ORIGIN}/mcp/images?pass=${madeUp}`;
    assert.equal((await send(new Uint8Array(photo), url)).status, 401);
    assert.equal((await call(pictures, "GET", `/mcp/pictures?pass=${madeUp}`)).status, 401);
    const madeUpImage = call(media, "GET", `${data.url}?pass=${madeUp}`, {
      params: { name: data.url.slice("/media/".length) },
    });
    assert.equal((await madeUpImage).status, 404);
  }

  const name = data.url.slice("/media/".length);
  const stored = await openBlobs(contextFor()).get(`images/${name}`, { type: "arrayBuffer" });
  assert.equal((await sharp(Buffer.from(stored!)).metadata()).exif, undefined);

  const { id } = (await use("create_draft", { ...READY, body: data.markdown })).data;
  const other = (await use("create_draft", READY)).data;
  const passFor = async (id: string) =>
    new URL((await use("get_preview_link", { id })).data.url).searchParams.get("pass");
  const see = async (pass: string | null) =>
    (await call(media, "GET", `${data.url}?pass=${pass}`, { params: { name } })).status;
  const pass = await passFor(id);
  assert.equal(await see(pass), 200);
  assert.equal(await see(await passFor(other.id)), 404);
  assert.equal(await see(new URL(link).searchParams.get("pass")), 404);
  // Neither kind of link is a way in to the studio or the tools.
  assert.equal((await call(mcp, "POST", "/mcp", { token: pass!, body: {} })).status, 401);
  assert.equal((await call(posts, "GET", "/", { cookie: `__Host-studio=${pass}` })).status, 401);

  const { data: all } = await call(connections, "GET", "/", { cookie });
  for (const { id } of all.connections) {
    await call(connections, "DELETE", "/", { cookie, params: { id } });
  }
  assert.equal(await see(pass), 404);
  assert.equal((await send(new Uint8Array(photo))).status, 401);
});

test("Claude can add an image with words of its own, and change one place in a post", async () => {
  const use = await claude(false);
  const dot = { create: { width: 8, height: 6, channels: 3, background: "red" } } as const;
  const data = (await sharp(dot).png().toBuffer()).toString("base64");
  const words = { alt: "A [red]\n dot", caption: 'The "dot" \\' };
  const { data: image } = await use("add_image", { data, ...words });
  const html = await renderMarkdown(image.markdown);
  assert.match(html, /alt="A red dot"/);
  assert.match(html, /<figcaption>The [“"]dot[”"] \\<\/figcaption>/);
  assert.match(html, /width="8" height="6"/);

  const url = "https://photos.test/a.png";
  assert.equal((await use("add_image", { alt: "x" })).failed, true);
  assert.equal((await use("add_image", { alt: "x", data, url })).failed, true);
  const svg = Buffer.from("<svg/>").toString("base64");
  assert.match((await use("add_image", { alt: "x", data: svg })).text, /PNG first/);
  assert.match((await use("add_image", { alt: "x", url: "http://a.test/" })).text, /https/);

  const body = "First.\n\nSame.\n\nSame.";
  const { data: made } = await use("create_draft", { title: "Edits", body });
  const { id, version } = made;
  const edit = (find: string, replace: string, at = version) =>
    use("edit_draft", { id, version: at, find, replace });
  assert.match((await edit("Same.", "x")).text, /more than once/);
  assert.match((await edit("Missing", "x")).text, /isn't in the post/);
  // "$&" would mean something to String.replace.
  const { data: edited } = await edit("First.", `First $&.\n\n${image.markdown}`);
  assert.equal("body" in edited, false, "the whole post isn't sent back");
  assert.equal(edited.changed, `First $&.\n\n${image.markdown}\n\nSame.\n\nSame.`);
  assert.equal((await use("get_post", { id })).data.body, edited.changed);
  assert.equal((await edit("First", "x")).failed, true, "the version is old");

  const elsewhere = { id, version: edited.version, body: "![a](https://photos.test/a.png)" };
  const { suggestions } = (await use("update_draft", elsewhere)).data;
  assert.ok(suggestions.some((tip: string) => tip.includes("another site")));
});

test("a post with every kind of formatting looks the same after it's saved in the studio", async () => {
  const image = imageMarkdown("/media/x.webp", "A dot", 'The "dot"');
  const body = `## A heading

**Bold**, *italic*, ~~struck out~~, \`code\`, [a link](https://example.com) and [one here](/blog/).

### A small heading

- One
- Two
  - Nested

1. First
2. Second

> A quote.

---

| Tool | Does |
| --- | --- |
| \`a\` | One |

\`\`\`ts
const x: number = 1;
\`\`\`

${image}

The end.`;
  const html = await renderMarkdown(body);
  const tags =
    "h2 h3 strong em del code a ul ol li blockquote hr table th td pre figure figcaption";
  for (const tag of tags.split(" ")) assert.match(html, new RegExp(`<${tag}[ >]`), tag);

  const studio = new MarkdownManager({ extensions: FORMATS });
  assert.equal(await renderMarkdown(studio.serialize(studio.parse(body))), html);
});

test("Claude sees what changed since the published post, or between two copies", async () => {
  const use = await claude(true);
  const body = "One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.";
  const { data: made } = await use("create_draft", { ...READY, body });
  const { id } = made;
  assert.match((await use("compare_draft", { id })).text, /no earlier copy/);
  const { data: live } = await use("publish_post", { id, version: await approve(id) });
  assert.equal((await use("compare_draft", { id })).data.same, true);

  const title = "A better title";
  const { data: edited } = await use("update_draft", { id, version: live.version, title });
  assert.deepEqual(edited.changed, { title });
  await use("edit_draft", { id, version: edited.version, find: "Two.", replace: "2." });
  const { data } = await use("compare_draft", { id });
  assert.deepEqual([data.from, data.to, data.same], ["published", "draft", false]);
  assert.deepEqual(data.title, { from: READY.title, to: title });
  assert.equal(data.body.length, 1);
  assert.match(data.body[0], /^-Two\.$/m);
  assert.match(data.body[0], /^\+2\.$/m);
  assert.doesNotMatch(data.body[0], /Five/);

  const draft = (await use("get_post", { id })).data;
  await use("update_draft", { id, version: draft.version, body: "Gone." });
  assert.match((await use("compare_draft", { id, from: "2020" })).text, /gone/);
  assert.match((await use("compare_draft", { id: "nope" })).text, /doesn't exist/);
});

test("a comparison with an earlier copy shows the edit, and a note that changed", async (t) => {
  const use = await claude();
  const { data: made } = await use("create_draft", { ...READY, note: "Look at this." });
  const { id } = made;
  // Edits close together are one copy, so this one is later.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60 * 1000 });
  const { data: noted } = await use("update_draft", { id, version: made.version, note: "Done." });
  const { data: first } = await use("compare_draft", { id });
  assert.deepEqual(first.note, { from: "Look at this.", to: "Done." });
  assert.deepEqual([first.same, first.body], [false, []]);
  await use("update_draft", { id, version: noted.version, body: "Rewritten." });
  const { data: second } = await use("compare_draft", { id });
  assert.match(second.body[0], /^\+Rewritten\.$/m);
});

test("only an image that nothing could still need can be deleted", async (t) => {
  const use = await claude(true);
  const dot = { create: { width: 8, height: 6, channels: 3, background: "red" } } as const;
  const data = (await sharp(dot).png().toBuffer()).toString("base64");
  const add = async () => (await use("add_image", { data, alt: "Dot" })).data;
  const [spare, drafted, earlier, live, binned] = await Promise.all(Array.from({ length: 5 }, add));

  await use("create_draft", { title: "Drafted", body: drafted.markdown });
  const { data: first } = await use("create_draft", { title: "Earlier", body: earlier.markdown });
  const cookie = await signIn();
  await call(posts, "PUT", "/", {
    cookie,
    params: { id: first.id },
    body: { version: first.version, changes: { body: "Without it." } },
  });
  assert.equal((await use("get_post", { id: first.id })).data.body, "Without it.");
  const { data: shown } = await use("create_draft", { ...READY, body: live.markdown });
  const { data: out } = await use("publish_post", {
    id: shown.id,
    version: await approve(shown.id),
  });
  await use("update_draft", { id: shown.id, version: out.version, body: "Without it." });
  const { data: gone } = await use("create_draft", { title: "Binned", body: binned.markdown });
  await use("delete_draft", { id: gone.id });

  assert.deepEqual((await use("list_unused_images", {})).data.images, [spare.url]);
  assert.match((await use("delete_image", { image: spare.url })).text, /last 10 minutes/);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60 * 1000 });
  for (const { url } of [drafted, earlier, live, binned]) {
    assert.match((await use("delete_image", { image: url })).text, /still uses/);
  }
  assert.equal((await use("delete_image", { image: spare.url })).failed, false);
  assert.equal((await use("view_image", { image: spare.url })).failed, true);
  assert.equal((await use("delete_image", { image: "/media/../drafts/x" })).failed, true);
});

test("a heading is found however it's quoted", () => {
  const headings = ["Don’t wait", "What I do", "What"].map((text) => ({ text }));
  assert.equal(findHeading(headings, "## don't wait")?.text, "Don’t wait");
  assert.equal(findHeading(headings, "what")?.text, "What");
  assert.equal(findHeading(headings, "I do")?.text, "What I do");
  assert.equal(findHeading(headings, "Other"), undefined);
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

test("an app that doesn't say who it is can only be Claude", async () => {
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
      can: ["draft", "publish", "moderate"],
    };
    assert.equal((await call(connections, "POST", "/", { cookie, body })).status, 400);
  }
});

const APP = "https://app.test/oauth/client.json";
const APP_CALLBACK = "https://app.test/callback";

/** Stands in for an app's website. Everything else is fetched as usual. */
function hostApp(metadata: object | string, address = APP) {
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (String(url) !== address) return realFetch(url, options);
    assert.equal(options?.redirect, "error");
    return new Response(typeof metadata === "string" ? metadata : JSON.stringify(metadata));
  });
}
const APP_FILE = { client_id: APP, client_name: "Claude", redirect_uris: [APP_CALLBACK] };

const asking = (changes: object = {}) => ({
  response_type: "code",
  client_id: APP,
  redirect_uri: APP_CALLBACK,
  code_challenge: createHash("sha256").update("secret").digest("base64url"),
  code_challenge_method: "S256",
  can: ["draft"],
  ...changes,
});

test("another app connects by saying who it is, and only it can use the code", async () => {
  hostApp(APP_FILE);
  const cookie = await signIn();
  const query = `?${new URLSearchParams({ client_id: APP, redirect_uri: APP_CALLBACK })}`;
  const params = { id: "app" };
  const { data: app } = await call(connections, "GET", `/${query}`, { cookie, params });
  // It can call itself Claude, so the site it came from is always shown too.
  assert.deepEqual([app.app, app.isClaude, app.host], ["Claude (app.test)", false, "app.test"]);

  const resource = `${ORIGIN}/mcp`;
  const { data } = await call(connections, "POST", "/", { cookie, body: asking({ resource }) });
  const back = new URL(data.url).searchParams;
  assert.equal(back.get("iss"), ORIGIN);
  const form = {
    grant_type: "authorization_code",
    code: back.get("code")!,
    redirect_uri: APP_CALLBACK,
    code_verifier: "secret",
    client_id: APP,
    resource,
  };
  assert.equal((await trade({ ...form, client_id: "https://evil.test/x.json" })).status, 400);
  assert.equal((await trade({ ...form, resource: "https://evil.test/mcp" })).status, 400);
  const { data: tokens } = await trade(form);
  assert.equal(tokens.scope, "read draft");
  const { data: made } = await useTool(tokens.access_token, "create_draft", { title: "Hi" });
  assert.equal(made.editedBy, "Claude (app.test)");

  const renew = { grant_type: "refresh_token", refresh_token: tokens.refresh_token };
  assert.equal((await trade(renew)).status, 400);
  assert.equal((await trade({ ...renew, client_id: APP })).status, 200);
});

test("an app can't send anyone somewhere it didn't list, or be somewhere private", async () => {
  hostApp(APP_FILE);
  const cookie = await signIn();
  const refused = async (changes: object) =>
    assert.equal(
      (await call(connections, "POST", "/", { cookie, body: asking(changes) })).status,
      400,
      JSON.stringify(changes),
    );
  await refused({ redirect_uri: "https://app.test/other" });
  await refused({ redirect_uri: "http://localhost:3000/callback" });
  await refused({ resource: "https://evil.test/mcp" });
  for (const client_id of [
    "https://localhost/x.json",
    "https://127.0.0.1/x.json",
    "https://[::1]/x.json",
    "https://169.254.169.254/latest",
    "https://db.internal/x.json",
    "https://app.test:8443/oauth/client.json",
    "https://user@app.test/oauth/client.json",
    "https://app.test/a/../oauth/client.json",
    "http://app.test/oauth/client.json",
  ]) {
    await refused({ client_id });
  }
});

test("an app's file has to be right, and can't point at a script", async () => {
  const cookie = await signIn();
  for (const [file, redirect_uri] of [
    ["not json", APP_CALLBACK],
    ["x".repeat(30_000), APP_CALLBACK],
    [{ ...APP_FILE, client_id: "https://other.test/x.json" }, APP_CALLBACK],
    // A name that hides or turns round the site's own name, which is shown after it.
    [{ ...APP_FILE, client_name: "Claude\u202E\n\u200B" }, APP_CALLBACK],
    [{ ...APP_FILE, redirect_uris: ["javascript:alert(1)"] }, "javascript:alert(1)"],
    [{ ...APP_FILE, redirect_uris: ["http://app.test/callback"] }, "http://app.test/callback"],
  ] as const) {
    hostApp(file);
    const { status } = await call(connections, "POST", "/", {
      cookie,
      body: asking({ redirect_uri }),
    });
    assert.equal(status, 400);
    mock.restoreAll();
  }
});

test("a program on this computer can listen on any port", async () => {
  const id = "https://claude.ai/oauth/claude-code-client-metadata";
  hostApp(
    { client_id: id, client_name: "Claude Code", redirect_uris: ["http://localhost/callback"] },
    id,
  );
  const cookie = await signIn();
  const ask = (redirect_uri: string) =>
    call(connections, "POST", "/", { cookie, body: asking({ client_id: id, redirect_uri }) });
  assert.equal((await ask("http://localhost:3118/callback")).status, 200);
  assert.equal((await ask("http://localhost:3118/elsewhere")).status, 400);
});

test("Claude's tokens renew, and stop working once disconnected", async () => {
  const cookie = await signIn();
  const { trade: start } = await connect(cookie);
  const first = (await start()).data;
  const renew = (refresh_token: string) => trade({ grant_type: "refresh_token", refresh_token });

  const second = (await renew(first.refresh_token)).data;
  const third = (await renew(second.refresh_token)).data;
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

/** Three frames of plain color, as an animated file. */
async function moving(format: "webp" | "gif", side = 60) {
  const frames = await Promise.all(
    ["red", "lime", "blue"].map((background) =>
      sharp({ create: { width: side, height: side / 2, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  );
  const image = sharp(frames, { join: { animated: true } });
  return image[format]({ delay: [100, 200, 300] }).toBuffer();
}

/** A PNG with an extra chunk after its header. Nothing here reads the checksum. */
function addChunk(png: Buffer, type: string, content: Buffer) {
  const chunk = Buffer.alloc(content.length + 12);
  chunk.writeUInt32BE(content.length, 0);
  chunk.write(type, 4, "latin1");
  content.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + content.length)), 8 + content.length);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

const stored = async (address: string) => {
  const name = address.slice("/media/".length);
  const bytes = await openBlobs(contextFor()).get(`images/${name}`, { type: "arrayBuffer" });
  return Buffer.from(bytes!);
};

test("an animated picture keeps moving, and the answer says so", async () => {
  const use = await claude(false);
  const add = async (bytes: Buffer) =>
    (await use("add_image", { data: bytes.toString("base64"), alt: "Colors" })).data;

  const { url, animated } = await add(await moving("webp", 2400));
  assert.equal(animated, true);
  assert.match(url, /-2000x1000\.webp$/);
  const { pages, delay } = await sharp(await stored(url)).metadata();
  assert.deepEqual([pages, delay], [3, [100, 200, 300]]);
  assert.equal((await add(await moving("gif"))).animated, true);

  const still = await sharp({ create: { width: 8, height: 6, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  assert.equal((await add(still)).animated, false);
  assert.equal((await add(await sharp(still).gif().toBuffer())).animated, false);
  assert.equal((await add(await sharp(still).webp().toBuffer())).animated, false);

  // This one says it's animated, but its other frames are gone.
  const webp = await moving("webp");
  const second = webp.indexOf("ANMF", webp.indexOf("ANMF") + 4);
  const single = Buffer.from(webp.subarray(0, second));
  single.writeUInt32LE(single.length - 8, 4);
  const { url: stillUrl, animated: moves } = await add(single);
  assert.equal(moves, false);
  assert.match(stillUrl, /-60x30\.webp$/);

  // Two frames, says the chunk that makes a PNG an animated one.
  const frames = Buffer.from("0000000200000000", "hex");
  const secret = addChunk(still, "tEXt", Buffer.from("Comment\0Filmed at home"));
  const png = await add(addChunk(secret, "acTL", frames));
  assert.equal(png.animated, true);
  assert.match(png.url, /-8x6\.png$/);
  const kept = await stored(png.url);
  assert.equal(isAnimated(kept), true);
  assert.equal(kept.includes("Filmed at home"), false);
  assert.equal((await sharp(kept).metadata()).width, 8);

  const huge = addChunk(addChunk(still, "acTL", frames), "tEXt", Buffer.alloc(4_000_000));
  await assert.rejects(saveImage(huge, contextFor()), /over 4 MB/);

  const link = (await use("get_upload_link")).data.url.slice(ORIGIN.length);
  const send = async (bytes: Buffer) =>
    (await call(upload, "POST", link, { body: new Uint8Array(bytes) })).data.animated;
  assert.deepEqual([await send(await moving("webp")), await send(still)], [true, false]);

  // The studio sends these as they are.
  const cookie = await signIn();
  const body = new Uint8Array(await moving("webp"));
  const path = "/api/studio/images?width=60&height=30";
  const { data } = await call(media, "POST", path, { cookie, body });
  assert.equal(isAnimated(await stored(data.url)), true);
});

test("see_draft says which pictures move", async () => {
  const use = await claude(false);
  const add = async (bytes: Buffer) =>
    (await use("add_image", { data: bytes.toString("base64"), alt: "Colors" })).data;
  const dot = { create: { width: 8, height: 6, channels: 3, background: "red" } } as const;
  const [moves, still] = [
    await add(await moving("webp")),
    await add(await sharp(dot).png().toBuffer()),
  ];
  const see = async (body: string) => {
    const { id } = (await use("create_draft", { title: "Look", body })).data;
    const taken = { parts: 1, pictures: ["AAAA"] };
    const { fetch } = globalThis;
    const fake = mock.method(globalThis, "fetch", async (url: string, options: RequestInit) =>
      String(url).startsWith(ORIGIN) ? Response.json(taken) : fetch(url, options),
    );
    const { data, text } = await use("see_draft", { id });
    assert.ok(data, text);
    fake.mock.restore();
    return data;
  };
  const about = await see(`${moves.markdown}\n\n${still.markdown}`);
  assert.deepEqual(about.animated, [moves.url]);
  assert.match(about.note, /one frame/);
  assert.equal("animated" in (await see(still.markdown)), false);
  const clip = `/media/${"0".repeat(8)}-0000-0000-0000-${"0".repeat(12)}-16x9.mp4`;
  assert.deepEqual((await see(`![A clip](${clip})`)).videos, [clip]);
});

test("Claude can only publish the version I approved", async () => {
  const cookie = await signIn();
  const use = await claude();
  const { data: made } = await use("create_draft", READY);
  const { id } = made;
  const publish = (version: string) => use("publish_post", { id, version });
  const read = async () => (await use("get_post", { id })).data;
  assert.match((await publish(made.version)).text, /hasn't approved this version/);

  // Neither a made-up field nor a tool can approve.
  const { data: sneaky } = await use("update_draft", {
    id,
    version: made.version,
    title: "Hello",
    approvedAt: new Date().toISOString(),
  });
  assert.equal((await publish(sneaky.version)).failed, true);
  const params = { id, action: "approve" };
  const { trade } = await connect(cookie);
  const token = (await trade()).data.access_token;
  const body = { version: sneaky.version };
  assert.equal((await call(posts, "POST", "/", { token, params, body })).status, 401);
  assert.equal(
    (await act(cookie, { post: { id }, version: made.version }, "approve")).status,
    409,
    "I saw an older version",
  );

  // Every kind of edit takes the approval away.
  const edits = [
    (version: string) => use("edit_draft", { id, version, find: "Hello.", replace: "Hello!" }),
    (version: string) => use("update_draft", { id, version, slug: "hi-there" }),
    (version: string) => use("update_draft", { id, version, note: "One more thing." }),
    async (version: string) => {
      const [{ at }] = JSON.parse((await use("list_versions", { id })).text);
      return use("restore_version", { id, version, at });
    },
  ];
  const second = { cookie, params: { id }, body: { version: (await read()).version, changes: {} } };
  await call(posts, "PUT", "/", second); // so that there's an earlier copy to restore
  for (const edit of edits) {
    const version = await approve(id);
    assert.ok((await read()).approvedAt);
    const { failed, text, data } = await edit(version);
    assert.equal(failed, false, text);
    assert.equal((await read()).approvedAt, null);
    assert.match((await publish(data.version)).text, /hasn't approved/);
  }

  // Putting Claude's note away changes nothing that readers see.
  const withNote = { version: await approve(id), changes: { note: "" } };
  const { data: tidied } = await call(posts, "PUT", "/", {
    cookie,
    params: { id },
    body: withNote,
  });
  assert.equal((await publish(tidied.version)).failed, false);

  const live = await read();
  await act(cookie, { post: { id }, version: live.version }, "unpublish");
  assert.match((await publish((await read()).version)).text, /hasn't approved/);

  await approve(id);
  await use("delete_draft", { id });
  const [deleted] = JSON.parse((await use("list_deleted", { kind: "draft" })).text);
  await use("restore_deleted", { kind: "draft", id: deleted.id });
  assert.match((await publish((await read()).version)).text, /hasn't approved/);
});

test("an admin can publish in the studio, but only I can approve", async () => {
  const cookie = await signIn();
  const admin = await signInAs("admin", contextFor());
  const saved = await draft(cookie);
  const writer = await signInAs("writer", contextFor(), "Sam");
  assert.equal((await act(admin, saved, "approve")).status, 403);
  assert.equal((await act(writer, saved, "approve")).status, 403);
  assert.equal((await act(writer, saved, "publish")).status, 403);
  const { status, data: live } = await act(admin, saved, "publish");
  assert.equal(status, 200);
  assert.equal((await act(writer, live, "undo")).status, 403);
  assert.equal((await act(admin, live, "undo")).status, 200);
});

test("undoing a publish gives readers back what they had, and Claude can't redo it", async () => {
  const cookie = await signIn();
  const use = await claude();
  const blog = openBlog(contextFor());
  const save = async (saved: { post: { id: string }; version: string }, changes: object) => {
    const body = { version: saved.version, changes };
    return (await call(posts, "PUT", "/", { cookie, params: { id: saved.post.id }, body })).data;
  };

  // The first time, there's nothing to go back to, so it leaves the site.
  const first = await draft(cookie);
  const { id } = first.post;
  const { data: out } = await act(cookie, first, "publish");
  const { data: off } = await act(cookie, out, "undo");
  assert.deepEqual([off.post.live, off.needsYou], [null, true]);
  assert.deepEqual(await blog.list(), []);
  assert.equal((await act(cookie, off, "undo")).status, 409, "it only works once");

  // Later, the old text and the old address come back, and the draft keeps the new ones.
  const { data: live } = await act(cookie, off, "publish");
  const before = await blog.get("hi");
  await act(cookie, await save(live, { slug: "hello", body: "New." }), "approve");
  const { data: approved } = await call(posts, "GET", "/", { cookie, params: { id } });
  const { data: moved } = await act(cookie, approved, "publish");
  assert.equal(await blog.movedTo("hi"), "hello");
  assert.equal(moved.changes, 0);
  const { data: undone } = await act(cookie, moved, "undo");
  assert.deepEqual(await blog.get("hi"), before);
  assert.deepEqual(await blog.list(), [before]);
  assert.deepEqual([await blog.movedTo("hi"), await blog.movedTo("hello")], [null, null]);
  assert.deepEqual([undone.post.body, undone.changes, undone.needsYou], ["New.", 2, true]);
  const again = await use("publish_post", { id, version: undone.version });
  assert.match(again.text, /hasn't approved/);

  // Once anything else has changed, it's too late.
  const { data: latest } = await act(cookie, undone, "publish");
  await save(latest, { body: "Newer." });
  assert.equal((await act(cookie, latest, "undo")).status, 409);

  const { data: gone } = await act(
    cookie,
    { post: { id }, version: (await use("get_post", { id })).data.version },
    "unpublish",
  );
  assert.equal((await act(cookie, gone, "undo")).status, 409);
});

test("a post says whether it needs me, and how much changed", async () => {
  const cookie = await signIn();
  const use = await claude();
  const list = async (as = cookie) => {
    const { data } = await call(posts, "GET", "/", { cookie: as });
    return data.posts.map((post: { needsYou: boolean; changes: number }) => [
      post.needsYou,
      post.changes,
    ]);
  };
  // My own half-written draft can wait, but not once Claude has worked on it.
  const mine = await draft(cookie, { title: "Half" });
  assert.deepEqual(await list(), [[false, 0]]);
  const { id } = mine.post;
  const { data: theirs } = await use("update_draft", {
    id,
    version: mine.version,
    body: "One.\n\nTwo.",
  });
  assert.deepEqual(await list(), [[true, 0]]);
  assert.deepEqual(await list(await signInAs("writer", contextFor(), "Sam")), [[false, 0]]);
  const { data: ready } = await use("update_draft", {
    id,
    version: theirs.version,
    slug: "half",
    description: "A half.",
  });
  const approved = await approve(id);
  assert.deepEqual(await list(), [[false, 0]]);
  assert.notEqual(ready.version, approved);
  const { data: live } = await use("publish_post", { id, version: approved });

  // A note isn't something that readers miss.
  const { data: noted } = await use("update_draft", { id, version: live.version, note: "Look." });
  assert.deepEqual(await list(), [[false, 0]]);
  assert.equal((await use("get_post", { id })).data.hasUnpublishedEdits, false);
  await use("update_draft", {
    id,
    version: noted.version,
    title: "Whole",
    body: "One!\n\nTwo.\n\nThree.",
  });
  assert.deepEqual(await list(), [[true, 3]]);
  const { data: seen } = await call(posts, "GET", "/", { cookie, params: { id, action: "live" } });
  assert.deepEqual(seen, {
    title: "Half",
    slug: "half",
    description: "A half.",
    body: "One.\n\nTwo.",
  });
});

test("each edited, new and removed paragraph counts once", async () => {
  const count = async (from: string, to: string) =>
    countChanges({ ...READY, body: from }, { ...READY, body: to });
  assert.equal(await count("* One\n* Two", "- One\n- Two"), 0, "it looks the same");
  assert.equal(await count("The cat sat here.\n\nEnd.", "The cat sat there.\n\nEnd."), 1);
  assert.equal(await count("All of it.\n\nEnd.", "Something else.\n\nEnd."), 1);
  assert.equal(await count("End.", "Something new.\n\nEnd."), 1);
  assert.equal(await count("Something old.\n\nEnd.", "End."), 1);
  assert.equal(await count("## Why\n\nA.", "## Why\n\nB.\n\n## Why\n\nA."), 2);
  assert.equal(await count("[Here](https://a.test)", "[Here](https://b.test)"), 1);
  const rows = await compareText(
    "Old one.\n\nThe cat sat here.",
    "The cat sat there.\n\nBrand new.",
  );
  assert.deepEqual(
    rows.map(({ before, after }) => [before, after]),
    [
      ["<p>Old one.</p>", undefined],
      ["<p>The cat sat here.</p>", "<p>The cat sat there.</p>"],
      [undefined, "<p>Brand new.</p>"],
    ],
  );
});

test("publishing answers briefly, and a post can be read without its text", async () => {
  const use = await claude();
  const { data: made } = await use("create_draft", READY);
  const { id } = made;
  const { data: short } = await use("get_post", { id, withoutBody: true });
  assert.equal("body" in short, false);
  assert.deepEqual([short.title, short.version], [READY.title, made.version]);
  assert.equal((await use("get_post", { id })).data.body, READY.body);

  const { data: live } = await use("publish_post", { id, version: await approve(id) });
  assert.deepEqual(Object.keys(live), ["id", "version", "publicUrl", "publishedAt"]);
  assert.equal((await use("get_post", { id })).data.version, live.version);
});

const CLIP = readFileSync("tests/clip.mp4");
/** The clip with something after it, so that it takes more than one part. */
const longClip = (length: number) => {
  const rest = Buffer.alloc(length - CLIP.length);
  rest.writeUInt32BE(rest.length, 0);
  rest.write("free", 4, "latin1");
  rest.write("Left behind", 8, "latin1");
  return Buffer.concat([CLIP, rest]);
};

test("a short video is uploaded in parts, checked, and plays from any point", async () => {
  const use = await claude();
  const still = { create: { width: 160, height: 90, channels: 3, background: "red" } } as const;
  const data = (await sharp(still).jpeg().toBuffer()).toString("base64");
  const poster = (await use("add_image", { data, alt: "Red" })).data.url;
  const words = { poster, alt: "Colors changing", caption: "A test" };

  /** Sends a video the way the command from the tool does. */
  async function send(video: Buffer) {
    const { upload: id, url, command } = (await use("get_video_upload_link")).data;
    assert.ok(command.includes(url));
    const answers = [];
    for (let part = 0; part <= 5; part++) {
      const body = new Uint8Array(video.subarray(part * 4_000_000, (part + 1) * 4_000_000));
      answers.push(
        await call(upload, "POST", `${url.slice(ORIGIN.length)}&part=${part}`, { body }),
      );
    }
    return { id, last: answers.at(-1)! };
  }

  const video = longClip(9_000_000);
  const { id: sent } = await send(video);
  assert.equal(
    (await use("add_video", { ...words, upload: sent, poster: "/media/x" })).failed,
    true,
  );
  const { data: added, text } = await use("add_video", { ...words, upload: sent });
  assert.match(added.url, /-160x90\.mp4$/, text);
  assert.equal(added.poster, added.url.replace(".mp4", ".webp"));
  assert.equal((await use("add_video", { ...words, upload: sent })).failed, true, "used up");

  const html = await renderMarkdown(added.markdown);
  assert.match(html, /^<figure><video [^>]*><\/video><figcaption>A test<\/figcaption><\/figure>$/);
  for (const part of [
    "controls",
    "muted",
    "playsinline",
    `poster="${added.poster}"`,
    'width="160"',
  ]) {
    assert.ok(html.includes(part), part);
  }
  assert.match(html, /aria-label="Colors changing"/);
  assert.doesNotMatch(html, /autoplay/);
  const studio = new MarkdownManager({ extensions: FORMATS });
  assert.equal(await renderMarkdown(studio.serialize(studio.parse(added.markdown))), html);

  const params = { name: added.url.slice("/media/".length) };
  const get = async (range?: string) => {
    const headers: Record<string, string> = range ? { range } : {};
    const request = new Request(ORIGIN + added.url, { headers });
    const response = await media(request, contextFor(params));
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, says: response.headers.get("content-range"), bytes };
  };
  assert.equal((await get()).status, 404, "it's private until it's published");
  const { data: made } = await use("create_draft", { ...READY, body: added.markdown });
  await use("publish_post", { id: made.id, version: await approve(made.id) });

  const whole = await get();
  assert.deepEqual([whole.status, whole.bytes.length], [200, video.length]);
  assert.equal(whole.bytes.includes("SECRETPLACE"), false);
  assert.equal(whole.bytes.includes("Left behind"), false);
  const ranges = [
    ["bytes=0-1", 0, 1],
    ["bytes=0-", 0, 3_999_999],
    ["bytes=3999990-8000009", 3_999_990, 8_000_009],
    ["bytes=8500000-", 8_500_000, 8_999_999],
    ["bytes=-10", 8_999_990, 8_999_999],
  ] as const;
  for (const [range, start, end] of ranges) {
    const { status, says, bytes } = await get(range);
    assert.deepEqual([status, says], [206, `bytes ${start}-${end}/9000000`]);
    assert.ok(bytes.equals(whole.bytes.subarray(start, end + 1)), range);
  }
  assert.equal((await get("bytes=9000000-")).status, 416);
  assert.equal(
    (await call(media, "GET", added.poster, { params: { name: added.poster.slice(7) } })).status,
    200,
  );

  assert.match((await send(longClip(20_000_001))).last.data.error, /over 20 MB/);
  const refuse = async (bytes: Buffer, why: RegExp) => {
    const { id } = await send(bytes);
    assert.match((await use("add_video", { ...words, upload: id })).text, why);
  };
  const swap = (from: string, to: string) =>
    Buffer.from(CLIP.toString("latin1").replaceAll(from, to), "latin1");
  await refuse(Buffer.from("<svg/>"), /isn't an MP4/);
  await refuse(CLIP.subarray(0, 2000), /damaged/);
  await refuse(swap("avc1", "hvc1"), /H\.264/);
  await refuse(swap("ftypisom", "ftypqt  "), /QuickTime/);
  for (const kind of ["text", "meta"]) await refuse(swap("vide", kind), /where it was filmed/);
});

test("an unused video is listed once, and deleted with its poster and parts", async (t) => {
  const cookie = await signIn();
  const id = crypto.randomUUID();
  const path = `/api/studio/videos?upload=${id}`;
  const jpeg = await sharp({ create: { width: 16, height: 9, channels: 3, background: "red" } })
    .jpeg()
    .toBuffer();
  const poster = new Uint8Array(jpeg);
  assert.equal((await call(media, "POST", path, { body: poster })).status, 401);
  assert.equal((await call(media, "POST", path, { cookie, body: poster })).status, 409);
  await call(media, "POST", `${path}&part=0`, { cookie, body: new Uint8Array(CLIP) });
  const { url } = (await call(media, "POST", path, { cookie, body: poster })).data;

  const use = await claude();
  assert.deepEqual((await use("list_unused_images")).data.images, [url]);
  const { data: made } = await use("create_draft", { ...READY, body: `![Colors](${url})` });
  assert.deepEqual((await use("list_unused_images")).data.images, []);
  assert.deepEqual((await use("check_links", { id: made.id })).data.broken, []);
  const { data: still } = await use("update_draft", {
    id: made.id,
    version: made.version,
    body: `![Still](${url.replace(".mp4", ".webp")})`,
  });
  assert.equal(still.id, made.id);
  assert.deepEqual((await use("list_unused_images")).data.images, [], "its poster is in use");

  const other = { cookie, body: new Uint8Array(CLIP) };
  await call(media, "POST", `/api/studio/videos?upload=${crypto.randomUUID()}&part=0`, other);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 32 * 24 * 60 * 60 * 1000 });
  await call(posts, "DELETE", "/", { cookie: await signIn(), params: { id: made.id } });
  t.mock.timers.setTime(Date.now() + 31 * 24 * 60 * 60 * 1000);
  await closeStats(new Request(ORIGIN), contextFor());
  assert.equal((await (await claude())("delete_image", { image: url })).failed, false);
  const { blobs } = await openBlobs(contextFor()).list();
  const left = blobs.filter(({ key }) => /^(images|videos|uploads)\//.test(key));
  assert.deepEqual(left, []);
});

const onProject = PROJECTS.find(({ video }) => video)?.video;
test("a project's video stays public when no post uses it", { skip: !onProject }, async () => {
  const cookie = await signIn();
  const src = onProject!.src;
  const blobs = openBlobs(contextFor());
  for (const address of [src, src.replace(".mp4", ".webp")]) {
    await blobs.set(address.replace("/media/", "images/"), "a file");
  }
  const saved = await draft(cookie, { ...READY, body: `![A tour](${src})` });
  const { data: published } = await act(cookie, saved, "publish");
  assert.equal((await act(cookie, published, "unpublish")).status, 200);
  assert.ok(await blobs.get(src.replace("/media/", "published-images/")));
  assert.deepEqual((await (await claude())("list_unused_images")).data.images, []);
});

test("a published post can move, and keeps its replies, its old address and its place", async () => {
  const cookie = await signIn();
  const blog = openBlog(contextFor());
  const save = async (id: string, changes: object) => {
    const { data } = await call(posts, "GET", "/", { cookie, params: { id } });
    const body = { version: data.version, changes };
    return (await call(posts, "PUT", "/", { cookie, params: { id }, body })).data;
  };
  const first = await draft(cookie);
  const { id } = first.post;
  await act(cookie, first, "publish");
  // Posts published before addresses were kept don't have these.
  const blobs = openBlobs(contextFor());
  for (const [key, field] of [
    [`drafts/${id}`, "addresses"],
    ["published/hi", "firstSlug"],
  ]) {
    const { [field]: _gone, ...older } = await blobs.get(key, { type: "json" });
    await blobs.setJSON(key, older);
  }
  const replies = openReplies(contextFor());
  const add = async (post: string) =>
    replies.add(await findThread(post, contextFor()), {
      name: "Ada",
      message: "Hello",
      createdAt: new Date().toISOString(),
      kind: "person",
    });
  await add("hi");

  const moved = await save(id, { slug: "hello" });
  assert.ok(await blog.get("hi"), "nothing moves until it's published again");
  assert.equal(await blog.get("hello"), null);
  assert.equal((await act(cookie, moved, "publish")).status, 200);
  const live = await blog.get("hello");
  assert.deepEqual([live?.firstSlug, await blog.get("hi")], ["hi", null]);
  assert.equal(await blog.movedTo("hi"), "hello");
  await add("hi");
  await add("hello");
  assert.equal((await replies.listFor(await findThread("hello", contextFor()))).length, 3);

  // Nobody else can take the old address, and a second move leaves no chain of redirects.
  assert.equal((await act(cookie, await draft(cookie), "publish")).status, 409);
  await act(cookie, await save(id, { slug: "hey" }), "publish");
  assert.deepEqual([await blog.movedTo("hi"), await blog.movedTo("hello")], ["hey", "hey"]);
  assert.equal((await blog.get("hey"))?.publishedAt, live?.publishedAt);

  // Going back mustn't send readers in circles.
  await act(cookie, await save(id, { slug: "hi" }), "publish");
  assert.deepEqual([await blog.movedTo("hi"), await blog.movedTo("hey")], [null, "hi"]);
  assert.equal((await blog.list()).length, 1);

  // Bringing back an earlier copy undoes a change of address that isn't out yet.
  const use = await claude();
  const { version: now } = (await use("get_post", { id })).data;
  const { data: pending } = await use("update_draft", { id, version: now, slug: "not-yet" });
  const history = { cookie, params: { id, action: "history" } };
  const [{ at }] = (await call(posts, "GET", "/", history)).data.copies;
  const { data: restored } = await call(posts, "POST", "/", {
    cookie,
    params: { id, action: "restore" },
    body: { version: pending.version, at },
  });
  assert.equal(restored.post.slug, "hi");

  // A move that stopped halfway leaves the post at its old address too.
  await blobs.setJSON("published/hey", await blog.get("hi"));
  await act(cookie, restored, "unpublish");
  assert.deepEqual(await blog.list(), []);
  assert.equal(await blog.movedTo("hey"), null);
  await act(cookie, await save(id, { slug: "again" }), "publish");
  assert.equal((await blog.get("again"))?.firstSlug, "hi");
});
