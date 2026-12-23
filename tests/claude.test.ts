/** What Claude can do with my private server, and what it leaves to me. */
import assert from "node:assert/strict";
import { test } from "node:test";
import posts from "../netlify/functions/studio-posts.mts";
import { REPLY_AS_OWNER } from "../netlify/lib/studio-tools/visitors.ts";
import { openGuestbook } from "../netlify/lib/visitors/guestbook.ts";
import { openReplies } from "../netlify/lib/visitors/replies.ts";
import { POST } from "./helpers/posts.ts";
import {
  act,
  approve,
  call,
  claude,
  connect,
  contextFor,
  ORIGIN,
  READY,
  signIn,
  useTool,
} from "./helpers/studio.ts";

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

test("Claude can read the visitor numbers", async () => {
  const { trade } = await connect(await signIn(), false);
  const token = (await trade()).data.access_token;
  assert.equal((await useTool(token, "get_reader_stats")).data.views, 0);
  const path = "/blog/hi/";
  assert.deepEqual((await useTool(token, "get_reader_stats", { path })).data, { path, readers: 0 });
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
