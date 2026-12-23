/**
 * Writing and publishing in the studio. Most of these check what must never happen: strangers writing,
 * and drafts being readable.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getStore } from "@netlify/blobs";
import { MarkdownManager } from "@tiptap/markdown";
import { OWNER } from "../src/config.ts";
import type { PostState } from "../src/studio/api.ts";
import { FORMATS } from "../src/studio/edit/formats.ts";
import { describe } from "../src/studio/edit/status.ts";
import closeStats from "../netlify/functions/close-stats.mts";
import mcp from "../netlify/functions/mcp.mts";
import connections from "../netlify/functions/studio-connections.mts";
import posts from "../netlify/functions/studio-posts.mts";
import { session } from "../netlify/lib/accounts/session.ts";
import { compareText, countChanges } from "../netlify/lib/posts/changes.ts";
import { renderMarkdown } from "../netlify/lib/posts/markdown.ts";
import { findHeading } from "../netlify/lib/posts/pictures.ts";
import { openBlobs, openBlog } from "../netlify/lib/posts/posts.ts";
import { imageMarkdown } from "../netlify/lib/posts/save-image.ts";
import { openTrash } from "../netlify/lib/storage/trash.ts";
import { openGuestbook } from "../netlify/lib/visitors/guestbook.ts";
import { openReplies } from "../netlify/lib/visitors/replies.ts";
import { findThread } from "../netlify/lib/visitors/send-reply.ts";
import { signInAs } from "./helpers/passkey.ts";
import { POST } from "./helpers/posts.ts";
import {
  act,
  approve,
  call,
  claude,
  connect,
  contextFor,
  draft,
  ORIGIN,
  READY,
  signIn,
  useTool,
} from "./helpers/studio.ts";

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

test("posts can't run code, and images get their size and caption", async () => {
  const html = await renderMarkdown(
    '<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n![Alt](/media/a-80x60.webp "Cap")',
  );
  assert.doesNotMatch(html, /script/);
  assert.match(html, /<figure><img[^>]+width="80" height="60"/);
  assert.match(html, /<figcaption>Cap<\/figcaption>/);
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

test("a heading is found however it's quoted", () => {
  const headings = ["Don’t wait", "What I do", "What"].map((text) => ({ text }));
  assert.equal(findHeading(headings, "## don't wait")?.text, "Don’t wait");
  assert.equal(findHeading(headings, "what")?.text, "What");
  assert.equal(findHeading(headings, "I do")?.text, "What I do");
  assert.equal(findHeading(headings, "Other"), undefined);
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

test("the status bar says what's true for readers before anything else", () => {
  const post = { live: { slug: "hi", at: "2026-01-01" }, approvedAt: null };
  const published = { post, changes: 0, isReady: true, needsYou: false, blockers: [] };
  const quiet = { clash: false, isUnsaved: false, justPublished: false, changedBy: null };
  const headline = (state: object, page: object = {}) =>
    describe({ ...published, ...state } as unknown as PostState, {
      ...quiet,
      mayPublish: true,
      ...page,
    })[1];

  assert.equal(headline({}), "This is live.");
  assert.equal(headline({}, { justPublished: true }), "It’s live.");
  assert.equal(headline({}, { isUnsaved: true }), "Your last changes aren’t saved yet.");
  assert.equal(headline({ changes: 1 }), "1 change is waiting for you.");
  assert.equal(
    headline({ changes: 2 }, { mayPublish: false }),
    `2 changes are waiting for ${OWNER}.`,
  );
  assert.equal(headline({ changes: 2 }, { changedBy: "Claude" }), "Claude just changed this.");
  assert.equal(
    headline({ changes: 2 }, { changedBy: "Claude", clash: true }),
    "Someone else changed this draft.",
  );
  assert.equal(headline({ post: { live: null, approvedAt: "2026-01-01" } }), "Approved.");
  assert.equal(headline({ post: { live: null } }), "This draft is ready for you.");
  assert.equal(headline({ post: { live: null }, isReady: false }), "This draft isn’t ready yet.");
});
