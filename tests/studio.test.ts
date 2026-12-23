/**
 * Runs the studio's functions against a local copy of Netlify Blobs. Most of these
 * check what must never happen: strangers writing, and drafts being readable.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { MarkdownManager } from "@tiptap/markdown";
import sharp from "sharp";
import closeStats from "../netlify/functions/close-stats.mts";
import mcp from "../netlify/functions/mcp.mts";
import media from "../netlify/functions/media.mts";
import pictures from "../netlify/functions/pictures.mts";
import oauth from "../netlify/functions/oauth.mts";
import connections from "../netlify/functions/studio-connections.mts";
import posts from "../netlify/functions/studio-posts.mts";
import upload from "../netlify/functions/upload.mts";
import { findHeading } from "../netlify/lib/posts/pictures.ts";
import { renderMarkdown } from "../netlify/lib/posts/markdown.ts";
import { imageMarkdown } from "../netlify/lib/posts/save-image.ts";
import { REPLY_AS_OWNER } from "../netlify/lib/studio-tools/visitors.ts";
import { openTrash } from "../netlify/lib/storage/trash.ts";
import { openBlobs, openBlog } from "../netlify/lib/posts/posts.ts";
import { openReplies } from "../netlify/lib/visitors/replies.ts";
import { session } from "../netlify/lib/accounts/session.ts";
import { openStore } from "../netlify/lib/visitors/notes.ts";
import { FORMATS } from "../src/studio/formats.ts";
import { startBlobs } from "./blobs.ts";
import { signInAs } from "./passkey.ts";
import { OWNER } from "../src/config.ts";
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
  await use("publish_post", { id: live.id, version: live.version });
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
  const { id } = await openStore(contextFor()).add({ name: "Ada", message: "Hello!", createdAt });
  await openStore(contextFor()).keepAddress(id, "ada@example.com");
  const use = await claude();
  await use("delete_guestbook_note", { id });
  assert.deepEqual(await openStore(contextFor()).list(10), []);

  const [deleted] = JSON.parse((await use("list_deleted", { kind: "note" })).text);
  const input = { kind: "note", id: deleted.id };
  assert.equal((await (await claude(false))("restore_deleted", input)).failed, true);
  // One kind's id must not open another's, or a drafts-only connection could publish with it.
  assert.equal((await use("restore_deleted", { ...input, kind: "reply" })).failed, true);
  await use("restore_deleted", input);
  assert.equal((await openStore(contextFor()).list(10))[0].id, id);
  // The privacy page says an address goes when its note does, so it never comes back.
  assert.deepEqual(await openStore(contextFor()).listAddresses(), []);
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
  const { data: live } = await use("publish_post", { id, version: made.version });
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
  const { data: out } = await use("publish_post", { id: shown.id, version: shown.version });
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
