/** What an app or an access token may do for the person who let it in, and when that ends. */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import connections from "../netlify/functions/studio-connections.mts";
import people from "../netlify/functions/studio-people.mts";
import { openConnections } from "../netlify/lib/accounts/connections.ts";
import { REPLY_AS_OWNER } from "../netlify/lib/studio-tools/visitors.ts";
import { makeKey } from "./helpers/passkey.ts";
import { OWNER } from "../src/config.ts";
import {
  accept,
  allow,
  askMcp,
  browser,
  type Browser,
  connect,
  contextFor,
  emails,
  invite,
  makeToken,
  ORIGIN,
  owner,
  PASSWORD,
  tools,
  trade,
} from "./helpers/people.ts";

test("a stolen refresh token stops working, and takes the app's connection with it", async () => {
  const { me } = await owner();
  const { token, refresh: first } = await connect(me);
  const renew = (refresh_token: string) => trade({ grant_type: "refresh_token", refresh_token });
  const second = (await renew(first)).data.refresh_token;
  assert.equal((await renew(first)).status, 200); // the app missed the reply and asked again
  const third = await renew(second);
  assert.equal(third.status, 200);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 60_000 });
  assert.equal(((await tools(token)) as string[]).includes("publish_post"), true);
  assert.equal((await renew(second)).status, 400);
  assert.equal((await renew(third.data.refresh_token)).status, 400);
  assert.equal(await tools(token), 401);
});

test("a code is spent for good, and useless once its person is gone", async () => {
  const { me } = await owner();
  const { trade } = await connect(me);
  const [{ id }] = (await me.call(connections, "GET", "/")).data.connections;
  assert.equal((await me.call(connections, "DELETE", "/", undefined, { id })).status, 200);
  assert.equal((await trade()).status, 400);

  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  const late = await allow(sam);
  const { people: everyone } = (await me.call(people, "GET", "/api/studio/people")).data;
  const { id: theirs } = everyone.find(({ name }: { name: string }) => name === "Sam");
  await me.call(people, "DELETE", `/api/studio/people/${theirs}`, undefined, { id: theirs });
  assert.equal((await late.trade()).status, 400);
  assert.deepEqual((await me.call(connections, "GET", "/")).data.connections, []);
});

test("someone who can't publish can't let an app do it either", async () => {
  const { me } = await owner();
  const kim = browser();
  await accept(kim, makeKey(ORIGIN), await invite(me, "Kim", "writer"));
  const { token } = await connect(kim); // asks for everything
  const allowed = await tools(token);
  assert.ok(allowed.includes("create_draft"));
  assert.equal(allowed.includes("publish_post"), false);
  assert.equal(allowed.includes("delete_guestbook_note"), false);
  assert.equal(allowed.includes("delete_image"), false, "it can't be undone");

  // A stranger can't let anything in at all.
  assert.equal((await connect(browser())).status, 401);
});

test("only my own apps can answer replies as me", async () => {
  const { me } = await owner();
  assert.ok((await tools((await connect(me)).token)).includes(REPLY_AS_OWNER));
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  const allowed = await tools((await connect(sam)).token);
  assert.ok(allowed.includes("set_who_may_reply"));
  assert.ok(allowed.includes("delete_image"));
  assert.equal(allowed.includes(REPLY_AS_OWNER), false);
});

test("only my own apps see how my audience grows, my launches and what people say about them", async () => {
  const { me } = await owner();
  const growth = async (who: Browser, can?: string[]) =>
    (await tools((await connect(who, can)).token)).filter((name) =>
      /_(growth|launch(es|_post)?|comments|comment_done)$|^suggest_/.test(name),
    );
  assert.deepEqual(await growth(me), [
    "get_growth",
    "check_growth",
    "log_growth",
    "get_launches",
    "plan_launch",
    "remove_launch",
    "prepare_launch_post",
    "get_comments",
    "check_comments",
    "add_comments",
    "suggest_reply",
    "set_comment_done",
  ]);
  assert.deepEqual(await growth(me, []), ["get_growth", "get_launches", "get_comments"]);
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  assert.deepEqual(await growth(sam), []);
});

test("my own app can ask every source for new numbers, and hears what went wrong", async () => {
  const { me } = await owner();
  const { token } = await connect(me);
  const realFetch = globalThis.fetch;
  mock.method(console, "error", () => {});
  mock.method(globalThis, "fetch", async (input: string | URL | Request, options?: RequestInit) => {
    const { hostname } = new URL(input instanceof Request ? input.url : input);
    if (hostname === "localhost") return realFetch(input, options);
    return new Response("{}", { status: 503 });
  });

  const { content, isError } = await askMcp(token, "tools/call", { name: "check_growth" });
  assert.ok(!isError, content[0].text);
  const { sources, canSee } = JSON.parse(content[0].text);
  const problemOf = (name: string) =>
    sources.find((source: { name: string }) => source.name === name).problem;
  assert.match(problemOf("github"), /didn’t answer/);
  assert.equal(problemOf("email"), null);
  assert.equal(canSee.search, false, "there's no key for it here");
});

test("only an app I let can see who has access, and it learns nothing that lets anyone in", async () => {
  const { me } = await owner();
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  const link = await invite(me, "Kim", "writer");
  const secret = (await makeToken(me, { name: "Old script" })).data.token;
  const everything = { can: ["draft", "publish", "moderate", "security"] };

  const usual = (await connect(me)).token;
  const theirs = (await makeToken(sam, everything)).data.token;
  for (const token of [usual, theirs]) {
    assert.equal((await tools(token)).includes("see_who_has_access"), false);
    const { isError } = await askMcp(token, "tools/call", { name: "see_who_has_access" });
    assert.equal(isError, true);
  }

  const mine = (await makeToken(me, { ...everything, name: "Mine" })).data.token;
  const look = async () => {
    const { content } = await askMcp(mine, "tools/call", { name: "see_who_has_access" });
    return content[0].text as string;
  };
  const text = await look();
  const seen = JSON.parse(text);
  assert.deepEqual(seen.password, { works: false });
  assert.deepEqual(
    seen.people.map(({ name, role, passkeys }: Record<string, never[]>) => [
      name,
      role,
      passkeys.length,
    ]),
    [
      [OWNER, "owner", 1],
      ["Sam", "admin", 1],
    ],
  );
  const [boss, other] = seen.people;
  assert.deepEqual(
    boss.apps.map(({ name, kind }: Record<string, string>) => `${name}, ${kind}`).sort(),
    ["Claude, app", "Mine, access token", "Old script, access token"],
  );
  assert.deepEqual(other.apps[0].can, ["read", "draft", "publish", "moderate"]);
  assert.deepEqual(
    seen.openInvites.map(({ name }: { name: string }) => name),
    ["Kim"],
  );
  assert.match(seen.recentActivity[0].did, /made the access token “Mine”/);

  // Not one stored key, id or hash, and none of the secrets.
  for (const name of ["accounts-preview", "blog-preview"]) {
    const store = getStore({ name, consistency: "strong" });
    for (const { key } of (await store.list()).blobs) {
      for (const part of key.split(/[/_]/).filter((part) => part.length > 30)) {
        assert.equal(text.includes(part), false, key);
      }
      const kept = (await store.get(key, { type: "text" }))!;
      for (const [word] of kept.matchAll(/[\w-]{32,}/g)) assert.equal(text.includes(word), false);
    }
  }
  for (const known of [link, secret.slice(5), mine.slice(5), PASSWORD]) {
    assert.equal(text.includes(known), false);
  }

  mock.timers.enable({ apis: ["Date"], now: Date.now() + 29 * 86_400_000 });
  assert.deepEqual(JSON.parse(await look()).openInvites, []);
});

test("an app only gets what I tick", async () => {
  const { me } = await owner();
  const reader = await tools((await connect(me, [])).token);
  assert.ok(reader.includes("list_posts"));
  for (const name of ["create_draft", "publish_post", "delete_guestbook_note"]) {
    assert.equal(reader.includes(name), false);
  }
  const moderator = await tools((await connect(me, ["moderate"])).token);
  assert.ok(moderator.includes("delete_guestbook_note"));
  assert.equal(moderator.includes("publish_post"), false);
  assert.equal((await connect(me, ["everything"])).status, 400);
});

test("an access token does what it was made for, until it ends, and is never kept", async () => {
  const { me } = await owner();
  const { status, data } = await makeToken(me);
  assert.equal(status, 201);
  const { token } = data;
  assert.match(
    emails.at(-1)!.text,
    new RegExp(`^${OWNER} made the access token “Backup script” to read and draft`),
  );
  const allowed = await tools(token);
  assert.ok(allowed.includes("create_draft"));
  assert.equal(allowed.includes("publish_post"), false);
  assert.equal(await tools(`${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`), 401);
  const [, id, secret] = token.match(/^crjs_([^_]+)_(.+)$/)!;
  assert.equal(await tools(`crjs_${crypto.randomUUID()}_${secret}`), 401);

  const store = getStore({ name: "blog-preview", consistency: "strong" });
  assert.equal((await store.get(`connections/${id}`, { type: "text" })).includes(secret), false);
  const { connections: listed } = (await me.call(connections, "GET", "/")).data;
  assert.equal(listed[0].app, "Backup script");
  assert.equal(JSON.stringify(listed).includes("hash"), false);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + 31 * 86_400_000 });
  assert.equal(await tools(token), 401);
});

test("an access token never outlives the trust in it", async () => {
  const { me } = await owner();
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "writer"));
  const everything = { can: ["draft", "publish", "moderate"] };
  const theirs = (await makeToken(sam, everything)).data.token;
  assert.equal((await tools(theirs)).includes("publish_post"), false);
  const { people: everyone } = (await me.call(people, "GET", "/api/studio/people")).data;
  const { id } = everyone.find(({ name }: { name: string }) => name === "Sam");
  await me.call(people, "DELETE", `/api/studio/people/${id}`, undefined, { id });
  assert.equal(await tools(theirs), 401);

  // It isn't a sign-in, so it can't make another.
  const { token } = (await makeToken(me, everything)).data;
  const request = new Request(`${ORIGIN}/api/studio/connections/token`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    body: JSON.stringify({ name: "Another", can: [], days: 365 }),
  });
  assert.equal((await connections(request, contextFor({ id: "token" }))).status, 401);

  const key = process.env.GUESTBOOK_KEY;
  process.env.GUESTBOOK_KEY = "another-key-for-this-test";
  assert.equal(await tools(token), 401);
  process.env.GUESTBOOK_KEY = key;
  assert.ok((await tools(token)).includes("publish_post"));
});

test("a link that a token made stops with the token", async (t) => {
  const { me } = await owner();
  const { token } = (await makeToken(me)).data;
  const caller = await openConnections(contextFor()).find(
    new Request(ORIGIN, { headers: { authorization: `Bearer ${token}` } }),
  );
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 30 * 24 * 60 * 60 * 1000 - 60_000 });
  const { makePass, checkPass } = openConnections(contextFor());
  const pass = { connection: caller!.id, post: "x" };
  const links = {
    preview: await makePass("preview", pass),
    upload: await makePass("upload", pass),
  };
  assert.deepEqual(await checkPass("preview", links.preview), pass);
  assert.deepEqual(await checkPass("upload", links.upload), pass);
  assert.equal(await checkPass("preview", links.upload), null);

  t.mock.timers.tick(2 * 60_000); // the token has ended, and the links have 28 minutes left
  assert.equal(await checkPass("preview", links.preview), null);
  assert.equal(await checkPass("upload", links.upload), null);
});

test("only an app that can write drafts can upload", async () => {
  const { me } = await owner();
  const { token } = (await makeToken(me, { can: ["moderate"] })).data;
  const allowed = await tools(token);
  assert.equal(allowed.includes("get_upload_link"), false);
  assert.ok(allowed.includes("see_draft"));
  const { find, makePass, checkPass } = openConnections(contextFor());
  const caller = await find(new Request(ORIGIN, { headers: { authorization: `Bearer ${token}` } }));
  assert.equal(
    await checkPass("upload", await makePass("upload", { connection: caller!.id })),
    null,
  );
});

test("nothing made while someone's passkeys were being replaced keeps working", async () => {
  const { me } = await owner();
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  const { token: app } = await connect(sam);
  const { token } = (await makeToken(sam)).data;
  assert.ok(Array.isArray(await tools(app)) && Array.isArray(await tools(token)));
  const { find, makePass, checkPass } = openConnections(contextFor());
  const caller = await find(new Request(ORIGIN, { headers: { authorization: `Bearer ${app}` } }));
  const link = await makePass("preview", { connection: caller!.id, post: "x" });
  assert.ok(await checkPass("preview", link));
  const store = getStore({ name: "accounts-preview", consistency: "strong" });
  const { people: everyone } = (await me.call(people, "GET", "/api/studio/people")).data;
  const { id } = everyone.find(({ name }: { name: string }) => name === "Sam");
  const person = await store.get(`people/${id}`, { type: "json" });
  await store.setJSON(`people/${id}`, { ...person, replacedAt: Date.now() });
  assert.deepEqual([await tools(app), await tools(token)], [401, 401]);
  assert.equal(await checkPass("preview", link), null);
});

test("an access token can't pass for Claude", async () => {
  const { me } = await owner();
  const { token } = (await makeToken(me, { name: "Claude" })).data;
  const headers = new Headers({ authorization: `Bearer ${token}` });
  const caller = await openConnections(contextFor()).find(new Request(ORIGIN, { headers }));
  assert.equal(caller?.app, "Claude (token)");
});

test("an access token needs a name, an end date and known rights", async () => {
  const { me } = await owner();
  for (const wrong of [{ name: " " }, { days: 9999 }, { days: undefined }, { can: ["people"] }]) {
    assert.equal((await makeToken(me, wrong)).status, 400);
  }
  assert.equal((await makeToken(browser())).status, 401);
});
