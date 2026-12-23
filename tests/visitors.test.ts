/** Signing in with Google, with a stand-in for Google and a local copy of Netlify Blobs. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { Context } from "@netlify/functions";
import { ALSO_KNOWN_AS, EMAIL, NAME } from "../src/config.ts";
import guestbook from "../netlify/functions/guestbook.mts";
import replies from "../netlify/functions/replies.mts";
import submit from "../netlify/functions/submit.mts";
import visitor from "../netlify/functions/visitor.mts";
import { seal, whoIs } from "../netlify/lib/accounts/auth.ts";
import { isPosingAsMe, looksLikeName } from "../netlify/lib/visitors/google.ts";
import { openGuestbook } from "../netlify/lib/visitors/guestbook.ts";
import { openReplies } from "../netlify/lib/visitors/replies.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { ada, answerAsGoogle, idToken, PICTURE } from "./helpers/google.ts";
import { signInAs } from "./helpers/passkey.ts";
import { POST } from "./helpers/posts.ts";

const SITE = "http://localhost";
const context = { deploy: { context: "deploy-preview" }, ip: "1.1.1.1" } as Context;

let stopBlobs: () => Promise<void>;
let claims: Record<string, unknown>;
let isForged: boolean;
/** What the site sent to swap a code for a name. */
let swapped: URLSearchParams | undefined;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = "only-ever-used-in-these-tests";
  process.env.RESEND_API_KEY = "test";
  process.env.GOOGLE_SIGN_IN_ID = "our-id";
  process.env.GOOGLE_SIGN_IN_SECRET = "our-secret";
  claims = { aud: "our-id", ...ada };
  isForged = false;
  swapped = undefined;

  mock.method(console, "warn", () => {}); // There's no cache to clear here.
  mock.method(console, "error", () => {});
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (String(url).startsWith("https://api.resend.com/")) return new Response("{}");
    if (options?.body instanceof URLSearchParams) swapped = options.body;
    const answer = await answerAsGoogle(String(url), () => idToken(claims, isForged));
    return answer ?? realFetch(url, options);
  });
});

afterEach(async () => {
  mock.timers.reset();
  mock.restoreAll();
  delete process.env.GOOGLE_SIGN_IN_ID;
  delete process.env.GOOGLE_SIGN_IN_SECRET;
  await stopBlobs();
});

const get = (path: string, cookie = "") =>
  visitor(new Request(SITE + path, { headers: { Cookie: cookie } }), context);

const cookieFrom = (response: Response, name: string) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .find((cookie) => cookie.startsWith(`${name}=`));

async function leave(next = "/guestbook/") {
  const response = await get(`/api/visitor/google?next=${encodeURIComponent(next)}`);
  const google = new URL(response.headers.get("location")!);
  return { google, trip: cookieFrom(response, "__Host-google")! };
}

/** Goes to Google and back. `nonce` is what Google was asked to repeat, unless a test changes it. */
async function signIn({ next = "/guestbook/", nonce = "" } = {}) {
  const { google, trip } = await leave(next);
  claims = { nonce: nonce || google.searchParams.get("nonce"), ...claims };
  const state = google.searchParams.get("state");
  const response = await get(`/api/visitor/google/done?code=abc&state=${state}`, trip);
  return {
    to: response.headers.get("location"),
    cookie: cookieFrom(response, "__Host-visitor"),
    google,
  };
}

function post(path: string, body: object, cookie = "", origin = SITE) {
  const request = new Request(SITE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: origin },
    body: JSON.stringify(body),
  });
  return submit(request, context);
}
const sign = (body: object, cookie?: string, origin?: string) =>
  post("/api/guestbook/sign", { message: "Hello!", ...body }, cookie, origin);

const readNotes = async () =>
  (await (await guestbook(new Request(`${SITE}/api/guestbook`), context)).json()).notes;

test("a visitor signs in and is asked for nothing but their name, email and picture", async () => {
  const { to, cookie, google } = await signIn({ next: `/blog/${POST}/` });
  assert.equal(to, `/blog/${POST}/#signed-in`);
  assert.equal(google.host, "accounts.google.com");
  assert.equal(google.searchParams.get("scope"), "openid email profile");

  assert.equal(swapped!.get("redirect_uri"), google.searchParams.get("redirect_uri"));
  const challenge = createHash("sha256").update(swapped!.get("code_verifier")!).digest("base64url");
  assert.equal(google.searchParams.get("code_challenge"), challenge);
  assert.doesNotMatch(google.href, /our-secret/);

  const who = await (await get("/api/visitor", cookie)).json();
  const { picture, ...rest } = who.visitor;
  assert.deepEqual(rest, { name: "Ada Lovelace", email: "ada@example.com" });
  assert.match(picture, /^\/api\/visitor\/picture\?v=[\w-]{12}$/); // not Google's own address
});

test("their picture comes by way of this site, and only from Google", async () => {
  const { cookie } = await signIn();
  const picture = await get("/api/visitor/picture", cookie);
  assert.equal(picture.headers.get("content-type"), "image/gif");
  assert.match(picture.headers.get("cache-control")!, /^private/);
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), PICTURE);
  assert.equal((await get("/api/visitor/picture")).status, 404);

  claims = { aud: "our-id", ...ada, picture: "https://example.com/googleusercontent.com" };
  const { cookie: other } = await signIn();
  assert.equal((await get("/api/visitor/picture", other)).status, 404);
  const { visitor: shown } = await (await get("/api/visitor", other)).json();
  assert.equal(shown.picture, undefined);
});

test("a picture that's too big, or isn't one, isn't passed on", async () => {
  const { cookie } = await signIn();
  const answers = [
    new Response(new Uint8Array(1_000_001), { headers: { "Content-Type": "image/png" } }),
    new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }),
  ];
  for (const answer of answers) {
    const google = mock.method(globalThis, "fetch", async () => answer);
    const { status } = await get("/api/visitor/picture", cookie);
    google.mock.restore();
    assert.equal(status, 404);
  }
});

test("someone can come back from Google to the message form", async () => {
  assert.equal((await signIn({ next: "/message/" })).to, "/message/#signed-in");
});

test("a note goes by the account's name, and the email stays private", async () => {
  const { cookie } = await signIn();
  const sent = { asVisitor: "yes", name: "Someone Else", email: "other@example.com" };
  assert.equal((await sign(sent, cookie)).status, 201);

  const notes = await readNotes();
  assert.equal(notes[0].name, "Ada Lovelace");
  assert.equal(notes[0].signedIn, true);
  assert.doesNotMatch(JSON.stringify(notes), /example\.com/);
  const addresses = await openGuestbook(context).listAddresses();
  assert.deepEqual(addresses, [{ id: notes[0].id, email: "ada@example.com" }]);
});

test("whose account it was is kept privately, until what they wrote is deleted", async () => {
  claims.sub = "1234567890";
  const { cookie } = await signIn();
  assert.doesNotMatch(await (await get("/api/visitor", cookie)).text(), /1234567890/);
  const reply = { post: POST, message: "Hi", asVisitor: "yes" };
  assert.doesNotMatch(await (await sign({ asVisitor: "yes" }, cookie)).text(), /1234567890/);
  assert.doesNotMatch(await (await post("/api/reply", reply, cookie)).text(), /1234567890/);
  assert.doesNotMatch(JSON.stringify(await readNotes()), /1234567890/);

  for (const store of [openGuestbook(context), openReplies(context)]) {
    const [id] = await store.listOwned("1234567890");
    assert.ok(await store.find(id));
    assert.deepEqual(await store.listOwned("123"), []);
    await store.remove(id);
    assert.deepEqual(await store.listOwned("1234567890"), []);
  }
});

test("a reply does too", async () => {
  const { cookie } = await signIn();
  const reply = { post: POST, message: "Good point.", asVisitor: "yes" };
  assert.equal((await post("/api/reply", reply, cookie)).status, 201);
  const request = new Request(`${SITE}/api/replies?post=${POST}`);
  const body = await (await replies(request, context)).json();
  assert.equal(body.replies[0].name, "Ada Lovelace");
  assert.equal(body.replies[0].signedIn, true);
  assert.doesNotMatch(JSON.stringify(body), /example\.com/);
});

test("a bad address in a field they never saw doesn't make a posted note look failed", async () => {
  const { cookie } = await signIn();
  assert.equal((await sign({ asVisitor: "yes", email: "not an address" }, cookie)).status, 201);
});

test("a visitor can delete what they wrote, and nobody else's, even with the same name", async () => {
  const { cookie: hers } = await signIn();
  claims = { aud: "our-id", ...ada, sub: "2" };
  const { cookie: namesake } = await signIn();
  await sign({ asVisitor: "yes" }, hers);
  await post("/api/reply", { post: POST, message: "Hi", asVisitor: "yes" }, hers);
  await sign({ name: "Ada Lovelace" });

  const stores = { guestbook: openGuestbook(context), replies: openReplies(context) };
  const remove = (path: string, id: string, cookie = "", origin = SITE) => {
    const headers = { Cookie: cookie, Origin: origin };
    const body = JSON.stringify({ id });
    const request = new Request(`${SITE}/api/${path}`, { method: "DELETE", headers, body });
    return (path === "guestbook" ? guestbook : replies)(request, context);
  };
  const { wrote } = await (await get("/api/visitor", hers)).json();
  assert.equal(wrote.length, 2);
  assert.deepEqual((await (await get("/api/visitor", namesake)).json()).wrote, []);
  const typed = (await readNotes()).find((note: { signedIn?: boolean }) => !note.signedIn);
  assert.equal((await remove("guestbook", typed.id, hers)).status, 403);

  for (const [path, store] of Object.entries(stores)) {
    const [id] = await store.listOwned("1");
    assert.equal((await remove(path, id)).status, 401);
    assert.equal((await remove(path, id, namesake)).status, 403);
    assert.equal((await remove(path, id, hers, "https://evil.example")).status, 403);
    assert.ok(await store.find(id));

    assert.equal((await remove(path, id, hers)).status, 200);
    assert.equal(await store.find(id), null);
    assert.deepEqual(await store.listAddresses(), []);
    assert.deepEqual(await store.listDeleted(), [], "no copy is kept");
  }
});

test("nobody has to sign in, and nobody can say they did", async () => {
  assert.equal((await sign({ name: "Grace", signedIn: true })).status, 201);
  assert.equal((await readNotes())[0].signedIn, undefined);
  assert.equal((await sign({ name: "Grace", asVisitor: "yes" })).status, 401);
  assert.equal((await sign({ asVisitor: "yes" }, "__Host-visitor=made.up")).status, 401);
});

test("another site can't post as a visitor or sign them out", async () => {
  const { cookie } = await signIn();
  assert.equal((await sign({ asVisitor: "yes" }, cookie, "https://evil.example")).status, 401);
  const headers = { Cookie: cookie!, Origin: "https://evil.example" };
  const request = new Request(`${SITE}/api/visitor`, { method: "DELETE", headers });
  assert.equal((await visitor(request, context)).status, 403);
});

test("a visitor's sign-in never opens the studio, even with my own email", async () => {
  await signInAs("owner", context);
  claims = { ...claims, name: ALSO_KNOWN_AS, email: EMAIL };
  const { cookie } = await signIn();
  const token = cookie!.split("=")[1];
  for (const name of ["__Host-visitor", "__Host-studio"]) {
    const request = new Request(SITE, { headers: { Cookie: `${name}=${token}` } });
    assert.equal(await whoIs(request, context), null);
  }
});

test("and a studio sign-in isn't a visitor", async () => {
  const cookie = await signInAs("owner", context);
  const value = cookie.split("=")[1];
  const who = await get("/api/visitor", `${cookie}; __Host-visitor=${value}`);
  assert.deepEqual(await who.json(), { visitor: null, wrote: [] });
});

test("an account with my name needs my address too", async () => {
  claims.name = NAME;
  const { cookie: poser } = await signIn();
  assert.equal((await sign({ asVisitor: "yes" }, poser)).status, 422);
  const reply = { post: POST, message: "Hi", asVisitor: "yes" };
  assert.equal((await post("/api/reply", reply, poser)).status, 422);

  claims = { aud: "our-id", ...ada, name: NAME, email: EMAIL };
  const { cookie: me } = await signIn();
  assert.equal((await sign({ asVisitor: "yes" }, me)).status, 201);

  claims = { aud: "our-id", ...ada, name: ALSO_KNOWN_AS, email: EMAIL, email_verified: false };
  const { cookie: unchecked } = await signIn();
  assert.equal((await sign({ asVisitor: "yes" }, unchecked)).status, 422);
});

test("a name is recognized however it's dressed up, and other people's are left alone", () => {
  const isTess = (name: string) => looksLikeName(name, ["Tess", "Theresa"], "Cottrell");
  const hers = [
    "Tess Cottrell",
    "TessCottrell",
    "TheRealTessCottrell",
    "tess_cottrell",
    "T e s s Cottrell",
    "Theresa Cottrell",
    "Tess J. Cottrell Jr.",
    "Cottrell, Tess",
    "Téss Cottréll",
    "Ｔｅｓｓ Ｃｏｔｔｒｅｌｌ",
    "Tess \u0421ottrell", // a Cyrillic С
    "Tess Cottr\u0435ll", // a Cyrillic е
    "TESS COTTREII",
    "Te5s Cottre11",
    "Tess\u200B Cott\u200Brell",
    "Theresa Cott\u200Brell",
    "Tess\u3164Cottrell", // a letter that looks like a space
    "Theresa\u3164Cottrell",
    "Tess Cottrel",
  ];
  for (const name of hers) assert.ok(isTess(name), name);
  const others = ["Tessa Cottrell", "Tess Martin", "Cottrell Crowe", "Ida Cottrell", "Тесс"];
  for (const name of others) assert.ok(!isTess(name), name);

  assert.ok(looksLikeName("ann.lee", ["Ann"], "Lee"));
  assert.ok(!looksLikeName("Joann Leeds", ["Ann"], "Lee"));
  assert.ok(looksLikeName("The Real Ed", ["Ed"], ""));
  assert.ok(!looksLikeName("Fred Smith", ["Ed"], ""));

  for (const name of [NAME, ALSO_KNOWN_AS]) assert.ok(isPosingAsMe({ name }), name);
});

test("an answer that isn't Google's, or isn't for this sign-in, is refused", async () => {
  const wrong: [string, Record<string, unknown>][] = [
    ["for another site", { aud: "someone-else" }],
    ["from somebody else", { iss: "https://evil.example" }],
    ["too old", { exp: Math.floor(Date.now() / 1000) - 60 }],
    ["nameless", { name: "" }],
  ];
  for (const [why, change] of wrong) {
    claims = { aud: "our-id", ...ada, ...change };
    const { to, cookie } = await signIn();
    assert.equal(to, "/guestbook/#sign-in-failed", why);
    assert.equal(cookie, undefined, why);
  }

  claims = { aud: "our-id", ...ada };
  assert.equal((await signIn({ nonce: "from-another-sign-in" })).cookie, undefined);

  claims = { aud: "our-id", ...ada };
  isForged = true;
  assert.equal((await signIn()).cookie, undefined);
});

test("only the browser that asked can come back", async () => {
  const [mine, other] = [await leave(), await leave()];
  const state = mine.google.searchParams.get("state");
  for (const trip of ["", other.trip, "__Host-google=made.up"]) {
    const response = await get(`/api/visitor/google/done?code=abc&state=${state}`, trip);
    assert.equal(response.headers.get("location"), "/guestbook/#sign-in-failed");
    assert.equal(cookieFrom(response, "__Host-visitor"), undefined);
  }
  assert.equal(swapped, undefined, "Google was never asked");
});

test("pressing Cancel goes back without a fuss", async () => {
  const { google, trip } = await leave(`/blog/${POST}/`);
  const state = google.searchParams.get("state");
  const response = await get(`/api/visitor/google/done?error=access_denied&state=${state}`, trip);
  assert.equal(response.headers.get("location"), `/blog/${POST}/`);
});

test("it can't be used to send people to another site", async () => {
  for (const next of ["https://evil.example/", "//evil.example/", "/\\evil.example/", "/studio/"]) {
    assert.equal((await signIn({ next })).to, "/guestbook/#signed-in", next);
    claims = { aud: "our-id", ...ada };
  }
});

const DAY = 24 * 60 * 60 * 1000;
const nobody = { visitor: null, wrote: [] };

test("signing out ends a sign-in, and the page's scripts can tell", async () => {
  const { cookie } = await signIn();
  const headers = { Cookie: cookie!, Origin: SITE };
  const request = new Request(`${SITE}/api/visitor`, { method: "DELETE", headers });
  const [sign, visitorCookie] = (await visitor(request, context)).headers.getSetCookie();
  assert.match(visitorCookie, /^__Host-visitor=; .*Max-Age=0; HttpOnly/);
  assert.match(sign, /^__Host-signed-in=; .*Max-Age=0; Secure/);
});

test("someone who keeps coming back stays signed in", async () => {
  let { cookie } = await signIn();
  const start = Date.now();
  mock.timers.enable({ apis: ["Date"], now: start });
  assert.deepEqual((await get("/api/visitor", cookie)).headers.getSetCookie(), []); // not every time
  for (const day of [300, 600, 900]) {
    mock.timers.setTime(start + day * DAY);
    const response = await get("/api/visitor", cookie);
    assert.equal((await response.clone().json()).visitor.name, ada.name, `after ${day} days`);
    const [sign, mine] = response.headers.getSetCookie();
    assert.match(mine, /Max-Age=31536000; HttpOnly; Secure/);
    assert.match(sign, /^__Host-signed-in=1; .*Max-Age=31536000; Secure/); // scripts can read it
    cookie = mine.split(";")[0];
  }
  mock.timers.setTime(start + (900 + 366) * DAY);
  assert.deepEqual(await (await get("/api/visitor", cookie)).json(), nobody);
});

test("a sign-in from when it lasted 30 days isn't made longer", async () => {
  const old = await seal("visitor", { account: "1", name: "Ada" }, 30 * 24 * 60 * 60, context);
  const cookie = `__Host-visitor=${old}`;
  const start = Date.now();
  mock.timers.enable({ apis: ["Date"], now: start + 29 * DAY });
  const response = await get("/api/visitor", cookie);
  assert.equal((await response.json()).visitor.name, "Ada");
  assert.deepEqual(response.headers.getSetCookie(), []);
  mock.timers.setTime(start + 31 * DAY);
  assert.deepEqual(await (await get("/api/visitor", cookie)).json(), nobody);
});

test("without the settings it's off", async () => {
  const { cookie } = await signIn();
  delete process.env.GOOGLE_SIGN_IN_SECRET;
  assert.equal((await get("/api/visitor/google")).status, 404);
  assert.deepEqual(await (await get("/api/visitor", cookie)).json(), { visitor: null, wrote: [] });
  assert.equal((await sign({ asVisitor: "yes" }, cookie)).status, 401);
  assert.equal((await sign({ name: "Grace" })).status, 201);
});

test("a picture is only kept if it's on Google's server", async () => {
  const good = "https://lh3.googleusercontent.com/a/ada=s96-c";
  const pictureFor = async (picture: unknown) => {
    claims = { aud: "our-id", ...ada, picture };
    const { cookie } = await signIn();
    return (await (await get("/api/visitor", cookie)).json()).visitor.picture;
  };
  assert.match(await pictureFor(good), /^\/api\/visitor\/picture\?v=/);
  for (const bad of [
    undefined,
    7,
    "not an address",
    "http://lh3.googleusercontent.com/a",
    "https://googleusercontent.com.evil.test/a",
    "https://evilgoogleusercontent.com/a",
    "https://me:secret@lh3.googleusercontent.com/a",
    "https://lh3.googleusercontent.com:8080/a",
    "https://8.8.8.8.bc.googleusercontent.com/a", // a server that anyone can rent
    `${good}${"x".repeat(500)}`,
  ]) {
    assert.equal(await pictureFor(bad), undefined, String(bad).slice(0, 60));
  }
});
