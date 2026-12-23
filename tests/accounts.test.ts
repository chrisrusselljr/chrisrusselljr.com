/**
 * Who can get in, and what they can do there. Most of these check what must never happen. The
 * passkeys are made up, but what checks them is real.
 */
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import closeStats from "../netlify/functions/close-stats.mts";
import guestbook from "../netlify/functions/guestbook.mts";
import mcp from "../netlify/functions/mcp.mts";
import oauth from "../netlify/functions/oauth.mts";
import account from "../netlify/functions/studio-account.mts";
import connections from "../netlify/functions/studio-connections.mts";
import people from "../netlify/functions/studio-people.mts";
import posts from "../netlify/functions/studio-posts.mts";
import replies from "../netlify/functions/studio-replies.mts";
import { openConnections } from "../netlify/lib/accounts/connections.ts";
import { REPLY_AS_OWNER } from "../netlify/lib/studio-tools/visitors.ts";
import { session } from "../netlify/lib/accounts/session.ts";
import { startBlobs } from "./blobs.ts";
import { makeKey, signInAs } from "./passkey.ts";
import { DOMAIN, OWNER } from "../src/config.ts";

const ORIGIN = "https://site.test";
const PASSWORD = "only-used-in-these-tests";

type Handler = (request: Request, context: Context) => Promise<Response>;

const contextFor = (params = {}, deploy = "deploy-preview") =>
  ({ deploy: { context: deploy }, params, ip: "1.1.1.1" }) as unknown as Context;

let stopBlobs: () => Promise<void>;
let emails: { subject: string; text: string }[];

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = PASSWORD;
  process.env.RESEND_API_KEY = "test";
  emails = [];
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (!String(url).startsWith("https://api.resend.com/")) return realFetch(url, options);
    emails.push(JSON.parse(String(options?.body)));
    return new Response("{}");
  });
});

afterEach(async () => {
  mock.timers.reset();
  mock.restoreAll();
  await stopBlobs();
});

/** A browser: it keeps the cookies it's given. */
function browser(site = ORIGIN, deploy?: string) {
  const jar = new Map<string, string>();
  return {
    jar,
    async call(handler: Handler, method: string, path: string, body?: object, params = {}) {
      const request = new Request(site + path, {
        method,
        headers: { origin: site, cookie: [...jar].map((pair) => pair.join("=")).join("; ") },
        body: body && JSON.stringify(body),
      });
      const response = await handler(request, contextFor(params, deploy));
      for (const cookie of response.headers.getSetCookie()) {
        const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/)!;
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
      return { status: response.status, data: await response.json() };
    },
  };
}
type Browser = ReturnType<typeof browser>;
type Key = ReturnType<typeof makeKey>;

const SESSION = "/api/studio/session";
const askForPasskey = ({ call }: Browser) => call(account, "GET", "/api/studio/challenge");

const ACCOUNT = "/api/studio/account";

const usePassword = async ({ call }: Browser, password = PASSWORD) =>
  (await call(session, "POST", SESSION, { password })).status;
const turnOffPassword = async ({ call }: Browser) =>
  (await call(account, "DELETE", `${ACCOUNT}/password`, undefined, { part: "password" })).status;

async function addPasskey(me: Browser, key: Key) {
  const params = { part: "passkeys" };
  const { status, data } = await me.call(account, "POST", `${ACCOUNT}/passkeys`, {}, params);
  if (status !== 200) return status;
  const newPasskey = key.create(data.options);
  return (await me.call(account, "POST", `${ACCOUNT}/passkeys`, { newPasskey }, params)).status;
}
async function signIn(me: Browser, key: Key, quirks = {}) {
  const { data } = await askForPasskey(me);
  return (await me.call(session, "POST", SESSION, { passkey: key.use(data.options, quirks) }))
    .status;
}
const isIn = async ({ call }: Browser) => (await call(posts, "GET", "/")).status === 200;

async function invite(owner: Browser, name: string, role: string) {
  const { data } = await owner.call(people, "POST", "/api/studio/people", { name, role });
  return new URL(data.url).hash.slice(1);
}
async function accept(them: Browser, key: Key, secret: string) {
  const { status, data } = await them.call(session, "POST", SESSION, { invite: secret });
  if (status !== 200) return status;
  const newPasskey = key.create(data.options);
  return (await them.call(session, "POST", SESSION, { newPasskey })).status;
}
/** Me, signed in with a passkey, and with no password any more. */
async function owner() {
  const me = browser();
  const key = makeKey(ORIGIN);
  assert.equal(await usePassword(me), 200);
  assert.equal(await addPasskey(me, key), 200);
  assert.equal(await signIn(me, key), 200);
  assert.equal(await turnOffPassword(me), 200);
  return { me, key };
}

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

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

async function trade(fields: Record<string, string>) {
  const form = { grant_type: "authorization_code", redirect_uri: CLAUDE, ...fields };
  const body = new URLSearchParams(form);
  const request = new Request(`${ORIGIN}/oauth/token`, { method: "POST", body });
  const response = await oauth(request, contextFor());
  return { status: response.status, data: await response.json() };
}

const VERIFIER = "v".repeat(43);

/** Lets Claude act for someone, as the connect page does. Returns its code, or the refusal. */
async function allow(who: Browser, can = ["draft", "publish", "moderate"]) {
  const asked = {
    response_type: "code",
    redirect_uri: CLAUDE,
    code_challenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    code_challenge_method: "S256",
    can,
  };
  const { status, data } = await who.call(connections, "POST", "/", asked);
  const code = status === 200 ? new URL(data.url).searchParams.get("code")! : "";
  return { status, data, trade: () => trade({ code, code_verifier: VERIFIER }) };
}

/** The same, and then collects Claude's tokens. */
async function connect(who: Browser, can?: string[]) {
  const { status, data, trade } = await allow(who, can);
  const tokens = (await trade()).data;
  return { status, data, trade, token: tokens.access_token, refresh: tokens.refresh_token };
}

/** Asks for something as an app would, or returns the status it was refused with. */
async function askMcp(token: string, method: string, params = {}) {
  const request = new Request(`${ORIGIN}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const response = await mcp(request, contextFor());
  if (response.status !== 200) return response.status as never;
  return (await response.json()).result;
}

/** The names of the tools a token can use, or the status it was refused with. */
async function tools(token: string) {
  const result = await askMcp(token, "tools/list");
  if (typeof result === "number") return result as never;
  return result.tools.map(({ name }: { name: string }) => name) as string[];
}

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

const makeToken = (who: Browser, changes = {}) =>
  who.call(
    connections,
    "POST",
    "/api/studio/connections/token",
    { name: "Backup script", can: ["draft"], days: 30, ...changes },
    { id: "token" },
  );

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
