/**
 * Who can get in, and what they can do there. Most of these check what must never happen. The
 * passkeys are made up, but what checks them is real.
 */
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import closeStats from "../netlify/functions/close-stats.mts";
import guestbook from "../netlify/functions/guestbook.mts";
import account from "../netlify/functions/studio-account.mts";
import connections from "../netlify/functions/studio-connections.mts";
import people from "../netlify/functions/studio-people.mts";
import posts from "../netlify/functions/studio-posts.mts";
import replies from "../netlify/functions/studio-replies.mts";
import { session } from "../netlify/lib/accounts/session.ts";
import { makeKey, signInAs } from "./helpers/passkey.ts";
import { DOMAIN, OWNER } from "../src/config.ts";
import {
  accept,
  ACCOUNT,
  addPasskey,
  allow,
  askForPasskey,
  browser,
  type Browser,
  CLAUDE,
  connect,
  contextFor,
  emails,
  invite,
  isIn,
  makeToken,
  ORIGIN,
  owner,
  PASSWORD,
  SESSION,
  signIn,
  tools,
  trade,
  turnOffPassword,
  usePassword,
} from "./helpers/people.ts";

test("my account says how this browser signed in, and with which passkey", async () => {
  const me = browser();
  const [first, second] = [makeKey(ORIGIN), makeKey(ORIGIN)];
  const how = async (who: Browser) => (await who.call(account, "GET", ACCOUNT)).data.signedInWith;
  assert.equal(await usePassword(me), 200);
  assert.deepEqual(await how(me), { by: "password" });
  assert.equal(await addPasskey(me, first), 200);
  assert.equal(await addPasskey(me, second), 200);
  assert.equal(await signIn(me, second), 200);
  assert.deepEqual(await how(me), { by: "passkey", passkey: second.id });

  const sam = browser();
  const key = makeKey(ORIGIN);
  assert.equal(await accept(sam, key, await invite(me, "Sam", "writer")), 200);
  assert.deepEqual(await how(sam), { by: "passkey", passkey: key.id });
});

test("my password works until I've signed in with a passkey and turned it off", async () => {
  const me = browser();
  const key = makeKey(ORIGIN);
  assert.equal(await usePassword(me, "wrong"), 401);
  assert.equal(await isIn(me), false);
  assert.equal(await usePassword(me), 200);
  assert.equal(await isIn(me), true);
  assert.equal(emails.length, 0);
  assert.equal(await turnOffPassword(me), 409); // there'd be no way back in

  assert.equal(await addPasskey(me, key), 200);
  assert.match(emails.at(-1)!.text, /passkey was added/);
  assert.equal(await turnOffPassword(me), 403); // the passkey hasn't been tried yet
  const elsewhere = browser();
  assert.equal(await usePassword(elsewhere), 200);
  assert.match(emails.at(-1)!.text, /with your password/);

  const works = async () => (await me.call(account, "GET", ACCOUNT)).data.password;
  assert.equal(await signIn(me, key), 200);
  assert.equal(await works(), "on");
  assert.equal(await turnOffPassword(me), 200);
  assert.equal(await works(), "off");
  assert.equal(await isIn(me), true);
  assert.equal(await isIn(elsewhere), false);
  assert.equal(await usePassword(browser()), 403);
  assert.equal(await signIn(browser(), key), 200);
});

const turnOnPassword = async ({ call }: Browser) =>
  (await call(account, "PUT", `${ACCOUNT}/password`, undefined, { part: "password" })).status;

test("I can turn my password back on, but only with a passkey", async () => {
  const { me, key } = await owner();
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  assert.equal(await turnOnPassword(browser()), 401);
  assert.equal(await turnOnPassword(sam), 403);
  assert.equal((await sam.call(account, "GET", ACCOUNT)).data.password, null);
  assert.equal(await usePassword(browser()), 403);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60_000 });
  assert.equal(await turnOnPassword(me), 403); // that was too long ago
  assert.equal(await signIn(me, key), 200);
  assert.equal(await turnOnPassword(me), 200);
  assert.match(emails.at(-1)!.text, /turned back on/);
  const withPassword = browser();
  assert.equal(await usePassword(withPassword), 200);
  assert.equal(await turnOffPassword(me), 200);
  assert.equal(await isIn(withPassword), false);
  assert.equal(await usePassword(browser()), 403);
});

test("turning the password on doesn't stop a new one from ending what the old one signed", async () => {
  const { me, key } = await owner();
  const { token } = await connect(me);
  const old = process.env.GUESTBOOK_KEY;
  process.env.GUESTBOOK_KEY = "a-completely-new-password";
  assert.equal(await signIn(me, key), 200);
  assert.equal(await turnOnPassword(me), 200);
  assert.equal(await usePassword(browser(), "a-completely-new-password"), 200);
  process.env.GUESTBOOK_KEY = old;
  assert.equal(await tools(token), 401);
});

test("if I lose every passkey, a new password in Netlify lets me in to replace them", async () => {
  const { me, key: lost } = await owner();
  const { token } = await connect(me);
  process.env.GUESTBOOK_KEY = "a-completely-new-password";
  assert.equal(await isIn(me), false);
  assert.equal(await tools(token), 401);

  // Whoever has the lost passkey can't shut me out by turning off the new password first.
  const thief = browser();
  assert.equal(await signIn(thief, lost), 200);
  assert.equal(await turnOffPassword(thief), 409);

  const again = browser();
  assert.equal(await usePassword(again), 401);
  assert.equal(await usePassword(again, "a-completely-new-password"), 200);
  assert.match(emails.at(-1)!.text, /remove it/);
  const found = makeKey(ORIGIN);
  assert.equal(await addPasskey(again, found), 200);
  const remove = { part: "passkeys" };
  await again.call(account, "DELETE", `${ACCOUNT}/passkeys`, { id: lost.id }, remove);
  assert.equal(await isIn(thief), false);
  assert.equal(await signIn(browser(), lost), 401);
  assert.equal(await signIn(browser(), found), 200);

  // An older deploy still has the old password, but what it signed is over there too.
  process.env.GUESTBOOK_KEY = PASSWORD;
  assert.equal(await isIn(me), false);
  assert.equal(await tools(token), 401);
});

/** What a token of this site's would be signed with, by someone who only knows the password. */
const forge = (kind: string, body: string) =>
  createHmac("sha256", PASSWORD).update(`preview:${kind}:${body}`).digest("base64url");

test("knowing the password isn't enough to make a token once it's off", async () => {
  await owner();
  const code = {
    id: "x1",
    person: "owner",
    app: "Claude",
    client: null,
    redirectUri: CLAUDE,
    challenge: createHash("sha256").update("v").digest("base64url"),
    can: ["draft", "publish", "moderate"],
    approvedAt: Date.now(),
  };
  const sealed = JSON.stringify({ data: code, expires: Date.now() + 60_000 });
  const body = Buffer.from(sealed).toString("base64url");
  const answer = await trade({ code: `${body}.${forge("code", body)}`, code_verifier: "v" });
  assert.equal(answer.status, 400);
});

test("what a visitor is given can't be used to check a guess at the password", async () => {
  const visitor = browser();
  await askForPasskey(visitor);
  const [body, signature] = visitor.jar.get("__Host-passkey")!.split(".");
  assert.notEqual(signature, forge("ceremony", body));
  // The other half of the key is different in each store, and stays there.
  const store = getStore({ name: "accounts-preview", consistency: "strong" });
  assert.equal((await store.get("signing-secret", { type: "text" })).length, 43);
});

test("a stranger can't add a passkey, whatever they ask for", async () => {
  const { me } = await owner();
  const stranger = browser();
  assert.equal(await addPasskey(stranger, makeKey(ORIGIN)), 401);

  // Nor with a challenge that was for signing in, or one that was for me.
  const { data } = await askForPasskey(stranger);
  const user = { id: btoa("owner") };
  const fake = makeKey(ORIGIN).create({ ...data.options, rp: { id: "site.test" }, user });
  const finish = (who: Browser) => who.call(session, "POST", SESSION, { newPasskey: fake });
  assert.equal((await finish(stranger)).status, 400);
  const mine = await me.call(account, "POST", `${ACCOUNT}/passkeys`, {}, { part: "passkeys" });
  stranger.jar.set("__Host-passkey", me.jar.get("__Host-passkey")!);
  const newPasskey = makeKey(ORIGIN).create(mine.data.options);
  assert.equal((await stranger.call(session, "POST", SESSION, { newPasskey })).status, 400);
  const params = { part: "passkeys" };
  const path = `${ACCOUNT}/passkeys`;
  assert.equal((await stranger.call(account, "POST", path, { newPasskey }, params)).status, 401);

  // Someone I let in can't add one to my account either.
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  sam.jar.set("__Host-passkey", me.jar.get("__Host-passkey")!);
  assert.equal((await sam.call(account, "POST", path, { newPasskey }, params)).status, 403);
});

test("a passkey only signs in when it's genuine, verified and used on this site", async () => {
  const { key } = await owner();
  assert.equal(await signIn(browser(), key, { verified: false }), 401);
  assert.equal(await signIn(browser(), key, { origin: "https://evil.test" }), 401);

  // Someone else's key that says it's mine.
  const fake = makeKey(ORIGIN);
  const { data } = await askForPasskey(browser());
  fake.create({ ...data.options, rp: { id: "site.test" }, user: { id: btoa("owner") } });
  assert.equal(await signIn(browser(), fake), 401);

  assert.equal(await signIn(browser(), key), 200);
  key.rewind();
  assert.equal(await signIn(browser(), key), 401);
});

test("an answer can't be used twice, late, or without having been asked for", async () => {
  const { key } = await owner();
  const one = browser();
  const { data } = await askForPasskey(one);
  const cookies = new Map(one.jar);
  const passkey = key.use(data.options);
  const other = browser();
  assert.equal((await other.call(session, "POST", SESSION, { passkey })).status, 400);
  assert.equal((await one.call(session, "POST", SESSION, { passkey })).status, 200);

  const thief = browser();
  for (const [name, value] of cookies) thief.jar.set(name, value);
  assert.equal((await thief.call(session, "POST", SESSION, { passkey })).status, 401);

  const slow = browser();
  const asked = await askForPasskey(slow);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 6 * 60_000 });
  const late = { passkey: key.use(asked.data.options) };
  assert.equal((await slow.call(session, "POST", SESSION, late)).status, 400);
});

test("junk is refused, not crashed on", async () => {
  const me = browser();
  for (const junk of [{}, { id: "x" }, { response: { userHandle: "Li4vcGVvcGxl" } }, "text"]) {
    await askForPasskey(me);
    assert.equal((await me.call(session, "POST", SESSION, { passkey: junk })).status, 401);
  }
  assert.equal((await me.call(session, "POST", SESSION, { newPasskey: {} })).status, 400);
  assert.equal((await me.call(session, "POST", SESSION, { invite: "nope" })).status, 410);
});

test("the live site works with and without www, and nowhere else", async () => {
  const other = browser("https://abc--old-deploy.netlify.app", "production");
  assert.equal((await askForPasskey(other)).status, 403);
  assert.equal((await other.call(session, "POST", SESSION, { password: PASSWORD })).status, 403);

  const [www, bare] = [`https://www.${DOMAIN}`, `https://${DOMAIN}`];
  const me = browser(www, "production");
  const key = makeKey(www);
  assert.equal(await usePassword(me), 200);
  assert.equal(await addPasskey(me, key), 200);
  assert.equal(await signIn(browser(www, "production"), key), 200);
  assert.equal(await signIn(browser(bare, "production"), key, { origin: bare }), 200);
  assert.equal(await signIn(browser(www, "production"), key, { origin: "https://evil.test" }), 401);
  // A passkey from the live site is no use on a preview, which has people of its own.
  assert.equal(await signIn(browser(), key), 401);
});

test("signing out ends the session on the server too", async () => {
  const { me } = await owner();
  const copy = browser();
  for (const [name, value] of me.jar) copy.jar.set(name, value);
  assert.equal(await isIn(copy), true);
  await me.call(session, "DELETE", SESSION);
  assert.equal(await isIn(copy), false);
});

test("a session ends after two weeks, and can't be stretched", async () => {
  const { me } = await owner();
  const [id, expires, secret] = me.jar.get("__Host-studio")!.split(".");
  const longer = browser();
  longer.jar.set("__Host-studio", [id, Number(expires) + 9e9, secret].join("."));
  assert.equal(await isIn(longer), false);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 15 * 86_400_000 });
  assert.equal(await isIn(me), false);
});

test("nobody gets in without an invite, and an invite works once", async () => {
  const { me } = await owner();
  const secret = await invite(me, "Sam", "admin");
  const [sam, other] = [browser(), browser()];
  const key = makeKey(ORIGIN);
  assert.equal(await accept(sam, key, secret), 200);
  assert.equal(await isIn(sam), true);
  assert.equal(await accept(other, makeKey(ORIGIN), secret), 410);
  assert.equal(await signIn(other, key), 200);
  assert.match(emails.at(-1)!.text, /Sam used your invite/);

  const late = await invite(me, "Lee", "writer");
  const canceled = await invite(me, "Kim", "writer");
  const { data } = await me.call(people, "GET", "/api/studio/people");
  assert.equal(JSON.stringify(data).includes(canceled), false);
  const { id } = data.invites.find(({ name }: { name: string }) => name === "Kim");
  await me.call(people, "DELETE", `/api/studio/people/${id}?invite`, undefined, { id });
  assert.equal(await accept(browser(), makeKey(ORIGIN), canceled), 410);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 4 * 86_400_000 });
  assert.equal(await accept(browser(), makeKey(ORIGIN), late), 410);
});

test("only I can decide who gets in", async () => {
  const sam = browser();
  const cookie = await signInAs("admin", contextFor(), "Sam");
  sam.jar.set("__Host-studio", cookie.split("=")[1]);
  assert.equal((await sam.call(people, "GET", "/api/studio/people")).status, 403);
  const eve = { name: "Eve", role: "admin" };
  assert.equal((await sam.call(people, "POST", "/api/studio/people", eve)).status, 403);
  const me = { id: "test-sam" };
  assert.equal((await sam.call(people, "PUT", "/", { role: "admin" }, me)).status, 403);

  // And nobody can become a second owner, or change me.
  const { me: mine } = await owner();
  const second = { name: "Eve", role: "owner" };
  assert.equal((await mine.call(people, "POST", "/api/studio/people", second)).status, 400);
  assert.equal((await mine.call(people, "DELETE", "/", undefined, { id: "owner" })).status, 404);
});

test("a writer can write, but not change the public site", async () => {
  const context = contextFor();
  const kim = browser();
  kim.jar.set("__Host-studio", (await signInAs("writer", context, "Kim")).split("=")[1]);
  const { data } = await kim.call(posts, "POST", "/");
  assert.equal(data.post.editedBy, "Kim");
  const { id } = data.post;
  const version = { version: data.version };
  for (const action of ["publish", "unpublish"]) {
    assert.equal((await kim.call(posts, "POST", "/", version, { id, action })).status, 403);
  }
  assert.equal((await kim.call(guestbook, "DELETE", "/", { id: "x" })).status, 403);
  assert.equal((await kim.call(replies, "PUT", "/", { from: "nobody" })).status, 403);
  assert.equal((await kim.call(replies, "DELETE", "/", undefined, { agent: "x" })).status, 403);
  assert.equal((await kim.call(replies, "GET", "/")).status, 200);
  assert.equal((await kim.call(posts, "DELETE", "/", undefined, { id })).status, 200);
});

test("removing someone stops them and their apps right away, and so does a smaller role", async () => {
  const { me } = await owner();
  const sam = browser();
  const key = makeKey(ORIGIN);
  await accept(sam, key, await invite(me, "Sam", "admin"));
  const made = await connect(sam);
  assert.ok((await tools(made.token)).includes("publish_post"));

  const { data } = await me.call(people, "GET", "/api/studio/people");
  const { id, apps } = data.people.find(({ name }: { name: string }) => name === "Sam");
  assert.equal(apps[0].app, "Claude");
  await me.call(people, "PUT", "/", { role: "writer" }, { id });
  assert.equal((await tools(made.token)).includes("publish_post"), false);

  await me.call(people, "DELETE", `/api/studio/people/${id}`, undefined, { id });
  assert.equal(await isIn(sam), false);
  assert.equal(await signIn(browser(), key), 401);
  assert.equal(await tools(made.token), 401);
});

test("someone who lost their passkey gets a link from me, and the old one stops working", async () => {
  const { me } = await owner();
  const sam = browser();
  const [lost, found] = [makeKey(ORIGIN), makeKey(ORIGIN)];
  await accept(sam, lost, await invite(me, "Sam", "admin"));
  const { data } = await me.call(people, "GET", "/api/studio/people");
  const { id } = data.people.find(({ name }: { name: string }) => name === "Sam");
  const link = (await me.call(people, "POST", `/api/studio/people/${id}`, {}, { id })).data.url;
  assert.equal(await accept(browser(), found, new URL(link).hash.slice(1)), 200);
  assert.equal(await isIn(sam), false);
  assert.equal(await signIn(browser(), lost), 401);
  assert.equal(await signIn(browser(), found), 200);
});

test("a new link for lost passkeys ends the older ones, and disconnects their apps", async () => {
  const { me } = await owner();
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  const { token } = await connect(sam);
  const { data } = await me.call(people, "GET", "/api/studio/people");
  const { id } = data.people.find(({ name }: { name: string }) => name === "Sam");
  const reset = async () => {
    const { data } = await me.call(people, "POST", `/api/studio/people/${id}`, {}, { id });
    return new URL(data.url).hash.slice(1);
  };
  const [older, newer] = [await reset(), await reset()];
  assert.equal(await accept(browser(), makeKey(ORIGIN), older), 410);
  assert.ok((await tools(token)).includes("publish_post"));
  const early = await allow(sam); // approved, but not collected yet
  assert.equal(await accept(browser(), makeKey(ORIGIN), newer), 200);
  assert.equal(await tools(token), 401);
  assert.equal((await early.trade()).status, 400);
  assert.equal(await accept(browser(), makeKey(ORIGIN), older), 410);
});

test("letting anyone or anything in needs a passkey from the last few minutes", async () => {
  const { me, key } = await owner();
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60_000 });
  assert.equal(await isIn(me), true);
  const passkeys = { part: "passkeys" };
  const tries = [
    await me.call(people, "POST", "/api/studio/people", { name: "Sam", role: "admin" }),
    await me.call(account, "POST", "/api/studio/account/passkeys", undefined, passkeys),
    await me.call(account, "DELETE", "/api/studio/account/passkeys", { id: key.id }, passkeys),
    await connect(me),
    await makeToken(me),
  ];
  for (const { status, data } of tries) assert.deepEqual([status, data.confirm], [403, true]);
  assert.equal(await signIn(me, key), 200);
  assert.equal((await connect(me)).status, 200);
});

test("I can add a spare passkey, and remove any but the last", async () => {
  const { me, key } = await owner();
  const spare = makeKey(ORIGIN);
  const path = "/api/studio/account/passkeys";
  const params = { part: "passkeys" };
  const remove = (id: string) => me.call(account, "DELETE", path, { id }, params);
  assert.equal((await remove(key.id)).status, 409);

  const { data } = await me.call(account, "POST", path, undefined, params);
  assert.equal(data.options.excludeCredentials[0].id, key.id);
  const newPasskey = spare.create(data.options);
  // What was asked for while signed in can't be used to join or set up.
  assert.equal((await me.call(session, "POST", SESSION, { newPasskey })).status, 400);
  const added = await me.call(account, "POST", path, { newPasskey }, params);
  assert.deepEqual(
    added.data.passkeys.map(({ label }: { label: string }) => label),
    ["Security key", "Security key"],
  );
  assert.equal(await signIn(browser(), spare), 200);
  assert.equal((await remove(key.id)).status, 200);
  assert.equal(await signIn(browser(), key), 401);
});

test("I can name my own passkeys, and nobody else's", async () => {
  const { me, key } = await owner();
  const name = (who: Browser, id: string, to: unknown) =>
    who.call(account, "PUT", `${ACCOUNT}/passkeys`, { id, name: to }, { part: "passkeys" });
  const names = async () =>
    (await me.call(account, "GET", ACCOUNT)).data.passkeys.map(
      ({ name, label }: { name?: string; label: string }) => [name, label],
    );

  assert.equal((await name(me, key.id, "  YubiKey ")).status, 200);
  assert.deepEqual(await names(), [["YubiKey", "Security key"]]);
  assert.equal(await signIn(browser(), key), 200);
  assert.deepEqual(await names(), [["YubiKey", "Security key"]]); // using it keeps its name

  assert.equal((await name(me, key.id, "x".repeat(41))).status, 400);
  assert.equal((await name(me, "missing", "YubiKey")).status, 404);
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  assert.equal((await name(sam, key.id, "Sam's")).status, 404);
  assert.equal((await name(browser(), key.id, "Mine")).status, 401);

  assert.equal((await name(me, key.id, " ")).status, 200);
  assert.deepEqual(await names(), [[undefined, "Security key"]]);
});

test("people only see and disconnect their own apps, except me", async () => {
  const { me } = await owner();
  const sam = browser();
  await accept(sam, makeKey(ORIGIN), await invite(me, "Sam", "admin"));
  await connect(me);
  await connect(sam);
  const list = async (who: Browser) =>
    (await who.call(connections, "GET", "/")).data.connections as { id: string; app: string }[];
  const [mine, ...others] = await list(me);
  const [theirs] = await list(sam);
  assert.equal(others.length, 0);
  assert.notEqual(mine.id, theirs.id);
  const remove = (who: Browser, id: string) =>
    who.call(connections, "DELETE", "/", undefined, { id });
  assert.equal((await remove(sam, mine.id)).status, 404);
  assert.equal((await remove(me, theirs.id)).status, 200);
});

test("I can see who did what", async () => {
  const { me } = await owner();
  const secret = await invite(me, "Sam", "admin");
  await accept(browser(), makeKey(ORIGIN), secret);
  const { data } = await me.call(people, "GET", "/api/studio/people");
  assert.deepEqual(
    data.activity.map(({ who, did }: { who: string; did: string }) => `${who} ${did}`),
    [
      "Sam joined as an admin",
      `${OWNER} invited Sam as an admin`,
      `${OWNER} turned off the password`,
      `${OWNER} added a passkey`,
      `${OWNER} signed in with the password`,
    ],
  );
});

test("what has ended is deleted at night, and nothing else is", async () => {
  const { me, key } = await owner();
  await invite(me, "Sam", "admin");
  const keys = async () =>
    (await getStore({ name: "accounts-preview", consistency: "strong" }).list()).blobs
      .map(({ key }) => key.split("/")[0])
      .sort();
  await closeStats(new Request(ORIGIN), contextFor());
  const before = [
    "activity",
    "invites",
    "password",
    "people",
    "sessions",
    "signing-secret",
    "used",
  ];
  assert.deepEqual([...new Set(await keys())], before);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 200 * 86_400_000 });
  await closeStats(new Request(ORIGIN), contextFor());
  assert.deepEqual(await keys(), ["password", "people", "signing-secret"]);
  assert.equal(await signIn(browser(), key), 200);
});
