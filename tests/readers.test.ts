/** Readers who said they can be remembered, and signups for new posts, against a local store. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import count from "../netlify/functions/count.mts";
import reader from "../netlify/functions/reader.mts";
import studioContacts from "../netlify/functions/studio-contacts.mts";
import studioReaders from "../netlify/functions/studio-readers.mts";
import submit from "../netlify/functions/submit.mts";
import visitorPage from "../netlify/functions/visitor.mts";
import { openRemembered } from "../netlify/lib/stats/remembered.ts";
import { summarize } from "../netlify/lib/stats/report.ts";
import { seal } from "../netlify/lib/accounts/auth.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { ada as adaAtGoogle, answerAsGoogle, idToken } from "./helpers/google.ts";
import { signInAs } from "./helpers/passkey.ts";

const ORIGIN = "https://site.test";
const DAY = 86_400_000;
const context = {
  deploy: { context: "deploy-preview" },
  ip: "1.1.1.1",
  geo: { city: "Brest", subdivision: { name: "Brittany" }, country: { name: "France" } },
  waitUntil: () => {},
} as unknown as Context;

let stopBlobs: () => Promise<void>;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = "only-used-in-these-tests";
  process.env.RESEND_API_KEY = "test";
  mock.method(console, "warn", () => {}); // There's no cache to clear here.
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", (url: string | URL, options?: RequestInit) =>
    String(url).startsWith("https://api.resend.com/")
      ? Promise.resolve(new Response("{}"))
      : realFetch(url, options),
  );
});

afterEach(async () => {
  mock.timers.reset();
  mock.restoreAll();
  await stopBlobs();
});

type Headers = Record<string, string>;
const request = (method: string, path: string, body?: object, headers: Headers = {}) =>
  new Request(ORIGIN + path, {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: body && JSON.stringify(body),
  });

/** Says yes, and returns the cookie a browser would send back. */
async function sayYes(headers: Headers = {}) {
  const response = await reader(request("POST", "/api/reader", undefined, headers), context);
  assert.equal(response.status, 201);
  const cookie = response.headers.get("set-cookie")!;
  assert.match(cookie, /^__Host-reader=[\da-f-]{36}; .*Max-Age=15552000; HttpOnly; Secure/);
  return cookie.split(";")[0];
}

const view = (changes: object = {}) => ({
  id: randomUUID(),
  day: new Date().toISOString().slice(0, 10),
  path: "/",
  source: "direct",
  clicks: [],
  ...changes,
});
const open = (body: object, headers: Headers = {}) =>
  count(request("POST", "/api/count", body, headers), context);
const send = async (path: string, body: object, headers: Headers = {}) =>
  (await submit(request("POST", path, body, headers), context)).status;

const keys = async () => {
  const { blobs } = await getStore("remembered-preview").list();
  return blobs.map(({ key }) => key).filter((key) => !key.startsWith("daily/"));
};
const kept = async (cookie: string) =>
  (await (await reader(request("GET", "/api/reader", undefined, { cookie }), context)).json()).kept;

async function studio(method: "GET" | "DELETE", what: "readers" | "contacts", body?: object) {
  const cookie = await signInAs("owner", context);
  const handler = what === "readers" ? studioReaders : studioContacts;
  return handler(request(method, `/api/studio/${what}`, body, { cookie }), context);
}

test("nobody is remembered without a yes", async () => {
  await open(view());
  await open(view(), { cookie: `__Host-reader=${randomUUID()}` }); // made up
  await send("/api/guestbook/sign", { name: "Ada", message: "Hi", email: "ada@example.com" });
  assert.deepEqual(await keys(), []);
  assert.equal((await summarize(context, 1)).views, 2);
});

test("someone who said yes has a history, and still counts once", async () => {
  const cookie = await sayYes();
  const first = view();
  await open(first, { cookie });
  await open({ ...first, clicks: ["/blog/"] }, { cookie });
  await open(view({ path: "/blog/", source: undefined }), { cookie });

  const { city, place, visits } = await kept(cookie);
  assert.deepEqual([city, place], ["Brest", "Brittany, France"]);
  assert.deepEqual(visits.map(({ path }: { path: string }) => path).sort(), ["/", "/blog/"]);
  const home = visits.find(({ path }: { path: string }) => path === "/");
  assert.deepEqual(home.clicks, ["/blog/"]);
  assert.equal((await summarize(context, 1)).views, 2);
});

test("saying yes again keeps the history", async () => {
  const cookie = await sayYes();
  assert.equal(await sayYes({ cookie }), cookie);
});

test("a browser that says no is never remembered, whatever was clicked before", async () => {
  const headers = { "sec-gpc": "1" };
  const response = await reader(request("POST", "/api/reader", undefined, headers), context);
  assert.equal(response.status, 409);
  const cookie = await sayYes();
  await open(view(), { cookie, ...headers });
  assert.deepEqual((await kept(cookie)).visits, []);
});

test("other sites can't answer for someone, and my own visits aren't remembered", async () => {
  const elsewhere = { origin: "https://evil.test" };
  for (const method of ["POST", "DELETE"]) {
    const answer = request(method, "/api/reader", undefined, elsewhere);
    assert.equal((await reader(answer, context)).status, 403);
  }
  const cookie = await signInAs("owner", context);
  const mine = await reader(request("POST", "/api/reader", undefined, { cookie }), context);
  assert.equal(mine.status, 409);
});

test("an address is linked to a history, and forgetting deletes both cookie and history", async () => {
  const cookie = await sayYes();
  const from = { name: "Ada", email: "ada@example.com", message: "Hello!" };
  assert.equal(await send("/api/message", from, { cookie }), 201);
  assert.equal((await kept(cookie)).emails[0].from, "a message");

  const { contacts } = await (await studio("GET", "contacts")).json();
  assert.equal(contacts[0].email, "ada@example.com");
  assert.equal(contacts[0].reader, cookie.split("=")[1]);

  await open(view(), { cookie });
  const answer = await reader(request("DELETE", "/api/reader", undefined, { cookie }), context);
  assert.match(answer.headers.get("set-cookie")!, /Max-Age=0/);
  assert.deepEqual(await keys(), []);
  await open(view(), { cookie }); // a page that was still open
  assert.deepEqual(await keys(), []);
});

test("nothing is left of someone who's forgotten while pages are still being counted", async () => {
  for (let round = 0; round < 5; round++) {
    const cookie = await sayYes();
    const views = Array.from({ length: 5 }, () => open(view(), { cookie }));
    await reader(request("DELETE", "/api/reader", undefined, { cookie }), context);
    await Promise.all(views);
    assert.deepEqual(await keys(), []);
  }
});

test("the nightly tidying removes anything whose person is gone", async () => {
  const store = getStore("remembered-preview");
  const day = new Date().toISOString().slice(0, 10);
  await store.setJSON(`visits/${randomUUID()}/${day}_x`, {});
  await store.setJSON(`linked/${randomUUID()}/x`, {});
  await openRemembered(context).clearOld();
  assert.deepEqual(await keys(), []);
});

test("signing up saves an address once, and never says it was there already", async () => {
  const sign = (email: string, more = {}) =>
    send("/api/subscribe", { email, page: "/blog/", ...more });
  assert.equal(await sign("ada@example.com"), 201);
  assert.equal(await sign("Ada@Example.com"), 201);
  assert.equal(await sign("not an address"), 400);
  assert.equal(await sign(""), 400);
  assert.equal(await sign("bot@example.com", { website: "x" }), 201);
  const { contacts } = await (await studio("GET", "contacts")).json();
  assert.deepEqual(
    contacts.map(({ source, email }: { source: string; email: string }) => [source, email]),
    [["subscribers", "ada@example.com"]],
  );

  const [{ source, id }] = contacts;
  assert.equal((await studio("DELETE", "contacts", { source, id })).status, 200);
  assert.deepEqual(await keys(), []);
});

test("I can delete a person with every address they gave", async () => {
  const cookie = await sayYes();
  const email = "ada@example.com";
  await send("/api/guestbook/sign", { name: "Ada", message: "Hi", email }, { cookie });
  await send("/api/subscribe", { email }, { cookie });
  const { readers } = await (await studio("GET", "readers")).json();
  assert.deepEqual(readers[0].emails, [email]);

  assert.equal((await studio("DELETE", "readers", { id: readers[0].id })).status, 200);
  assert.deepEqual(await keys(), []);
  assert.deepEqual((await (await studio("GET", "contacts")).json()).contacts, []);
  assert.equal((await studio("DELETE", "readers", { id: readers[0].id })).status, 404);
});

test("only I can see readers, not even an admin", async () => {
  const get = (cookie = "") =>
    studioReaders(request("GET", "/api/studio/readers", undefined, { cookie }), context);
  assert.equal((await get()).status, 401);
  assert.equal((await get(await signInAs("admin", context))).status, 403);
});

test("a person is deleted a year after their last visit", async () => {
  const cookie = await sayYes();
  await open(view(), { cookie });
  const now = Date.now();
  mock.timers.enable({ apis: ["Date"], now: now + 300 * DAY });
  await open(view(), { cookie });
  const visits = async () => (await kept(cookie))?.visits.length;

  mock.timers.setTime(now + 400 * DAY);
  await openRemembered(context).clearOld();
  assert.equal(await visits(), 1);

  mock.timers.setTime(now + 700 * DAY);
  await openRemembered(context).clearOld();
  assert.deepEqual(await keys(), []);
});

const PICTURE = "https://lh3.googleusercontent.com/a/ada";
const ada = { account: "1", name: "Ada Lovelace", email: "ada@example.com", picture: PICTURE };

/** The cookie of someone who's signed in with Google. */
async function google(visitor: object = ada) {
  process.env.GOOGLE_SIGN_IN_ID = "id";
  process.env.GOOGLE_SIGN_IN_SECRET = "secret";
  return `__Host-visitor=${await seal("visitor", visitor, 60, context)}`;
}
/** Says yes to the notice as it is now, which covers Google, and returns the reader's cookie. */
async function linkGoogle(cookie: string, headers: Headers = {}) {
  const yes = request("POST", "/api/reader", { google: true }, { cookie, ...headers });
  const response = await reader(yes, context);
  return { status: response.status, cookie: response.headers.get("set-cookie")?.split(";")[0]! };
}
/** Goes to Google and back with whatever cookies the browser has, and returns the ones it's given. */
async function signIn(cookie = "", claims: object = {}, headers: Headers = {}) {
  process.env.GOOGLE_SIGN_IN_ID = "id";
  process.env.GOOGLE_SIGN_IN_SECRET = "secret";
  const visit = (path: string, cookies: string) =>
    visitorPage(new Request(ORIGIN + path, { headers: { ...headers, cookie: cookies } }), context);
  const left = await visit("/api/visitor/google", cookie);
  const asked = new URL(left.headers.get("location")!).searchParams;
  const trip = left.headers.getSetCookie()[0].split(";")[0];

  const usual = globalThis.fetch;
  const nonce = asked.get("nonce");
  const google = mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
    const token = () => idToken({ aud: "id", nonce, ...adaAtGoogle, ...claims });
    return (await answerAsGoogle(String(url), token)) ?? usual(url, init);
  });
  const back = `/api/visitor/google/done?code=abc&state=${asked.get("state")}`;
  const response = await visit(back, `${cookie}; ${trip}`);
  google.mock.restore();
  assert.match(response.headers.get("location")!, /#signed-in$/);
  return response.headers.getSetCookie();
}
const listReaders = async () => (await (await studio("GET", "readers")).json()).readers;
const fullHistory = async (id: string) => {
  const cookie = await signInAs("owner", context);
  const asked = request("GET", `/api/studio/readers?id=${id}`, undefined, { cookie });
  return (await studioReaders(asked, context)).json();
};

test("signing in after a no, or no answer, keeps nothing about their visits", async () => {
  const cookies = await signIn();
  assert.ok(cookies.some((cookie) => cookie.startsWith("__Host-visitor=")));
  assert.ok(!cookies.some((cookie) => cookie.startsWith("__Host-reader=")));
  await open(view(), { cookie: cookies.map((cookie) => cookie.split(";")[0]).join("; ") });
  assert.deepEqual(await keys(), []);

  // The same for someone who said yes first, and then no.
  const { cookie } = await linkGoogle("");
  await reader(request("DELETE", "/api/reader", undefined, { cookie }), context);
  await signIn(cookie);
  await open(view(), { cookie });
  assert.deepEqual(await keys(), []);
});

test("a yes covers the Google account someone signs in with later", async () => {
  const { cookie } = await linkGoogle("");
  assert.equal((await kept(cookie)).account, null);
  await open(view(), { cookie });
  await signIn(cookie);
  const { account, emails, visits } = await kept(cookie);
  assert.deepEqual([account.name, emails[0].email, visits.length], [ada.name, ada.email, 1]);
});

test("a yes from before it covered Google keeps the history, without the account", async () => {
  const cookie = await sayYes();
  await open(view(), { cookie });
  await signIn(cookie);
  const { account, emails, visits } = await kept(cookie);
  assert.deepEqual([account, emails, visits.length], [null, [], 1]);

  // They see the new words when they're asked again. Saying yes then keeps what was there.
  assert.equal((await linkGoogle(cookie)).cookie, cookie);
  await signIn(cookie);
  const now = await kept(cookie);
  assert.deepEqual([now.account.name, now.visits.length], [ada.name, 1]);
});

test("someone who had ticked the old box stays linked, and up to date", async () => {
  const cookie = await sayYes();
  await openRemembered(context).linkAccount(cookie.split("=")[1], ada);
  await signIn(cookie, { name: "Ada King" });
  assert.equal((await kept(cookie)).account.name, "Ada King");
});

test("signing in to a browser with someone else's history leaves that alone", async () => {
  const { cookie } = await linkGoogle(await google());
  await open(view(), { cookie });
  const cookies = await signIn(cookie, { sub: "2", name: "Grace", email: "grace@example.com" });
  assert.ok(cookies.some((one) => /^__Host-reader=; .*Max-Age=0/.test(one)));
  const { account, visits } = await kept(cookie);
  assert.deepEqual([account.name, visits.length], [ada.name, 1]);
});

test("nothing is linked at sign-in if the browser asks not to be tracked", async () => {
  const { cookie } = await linkGoogle("");
  await signIn(cookie, {}, { "sec-gpc": "1" });
  assert.equal((await kept(cookie)).account, null);
});

test("trouble with a history doesn't stop someone signing in", async () => {
  const { cookie } = await linkGoogle("");
  await getStore("remembered-preview").set(`people/${cookie.split("=")[1]}`, "not JSON");
  mock.method(console, "error", () => {});
  assert.ok((await signIn(cookie)).some((one) => one.startsWith("__Host-visitor=")));
});

test("signing in with Google isn't a yes, and neither is a yes from an older page a link", async () => {
  const visitor = await google();
  await open(view(), { cookie: visitor });
  await send("/api/guestbook/sign", { message: "Hi", asVisitor: "yes" }, { cookie: visitor });
  assert.deepEqual(await keys(), []);

  const cookie = await sayYes({ cookie: visitor });
  await send(
    "/api/guestbook/sign",
    { message: "Hi", asVisitor: "yes" },
    {
      cookie: `${visitor}; ${cookie}`,
    },
  );
  const { account, emails } = await kept(cookie);
  assert.deepEqual([account, emails], [null, []]);
});

test("someone who links Google is a person, with what they read and wrote", async () => {
  const visitor = await google();
  const { status, cookie } = await linkGoogle(visitor);
  assert.equal(status, 201);
  await open(view(), { cookie });
  const note = { message: "Lovely site", asVisitor: "yes" };
  await send("/api/guestbook/sign", note, { cookie: `${visitor}; ${cookie}` });

  const [person] = await listReaders();
  assert.deepEqual([person.name, person.picture, person.emails], [ada.name, PICTURE, [ada.email]]);
  const { wrote, visits } = await fullHistory(person.id);
  assert.equal(visits.length, 1);
  assert.deepEqual([wrote[0].page, wrote[0].message], ["/guestbook/", "Lovely site"]);
  const { contacts } = await (await studio("GET", "contacts")).json();
  assert.deepEqual([contacts[0].picture, contacts[0].reader], [PICTURE, person.id]);
});

test("two browsers with one Google account are one person, but can't see each other", async () => {
  const visitor = await google();
  const [phone, laptop] = [await linkGoogle(visitor), await linkGoogle(visitor)];
  const other = await linkGoogle(await google({ account: "2", name: "Grace" }));
  await open(view({ path: "/blog/" }), { cookie: phone.cookie });
  await open(view(), { cookie: laptop.cookie });

  const readers = await listReaders();
  assert.equal(readers.length, 2);
  const person = readers.find(({ name }: { name: string }) => name === ada.name);
  const { contacts } = await (await studio("GET", "contacts")).json();
  assert.deepEqual(
    contacts.map(({ email }: { email: string }) => email),
    [ada.email],
  );
  assert.equal(person.views, 2);
  assert.equal((await fullHistory(person.id)).visits.length, 2);
  assert.equal((await kept(phone.cookie)).visits.length, 1);

  const forget = request("DELETE", "/api/reader", undefined, { cookie: phone.cookie });
  await reader(forget, context);
  assert.equal(await kept(laptop.cookie), null);
  assert.equal((await kept(other.cookie)).account.name, "Grace");
  assert.deepEqual((await listReaders()).length, 1);
});

test("two people who share a browser aren't mixed up", async () => {
  const visitor = await google();
  const laptop = await linkGoogle(visitor);
  const shared = await linkGoogle(visitor);
  await open(view({ path: "/blog/" }), { cookie: shared.cookie });

  const grace = await google({ account: "2", name: "Grace", email: "grace@example.com" });
  const theirs = await linkGoogle(`${grace}; ${shared.cookie}`);
  assert.notEqual(theirs.cookie, shared.cookie);
  const { account, emails, visits } = await kept(theirs.cookie);
  assert.deepEqual([account.name, emails.length, visits], ["Grace", 1, []]);
  // Saying yes again with the same account keeps the history.
  assert.equal((await linkGoogle(`${grace}; ${theirs.cookie}`)).cookie, theirs.cookie);

  await reader(request("DELETE", "/api/reader", undefined, { cookie: laptop.cookie }), context);
  assert.equal(await kept(shared.cookie), null);
  const people = await listReaders();
  assert.deepEqual(
    people.map(({ name }: { name: string }) => name),
    ["Grace"],
  );
});

test("a body that isn't an object is only a yes", async () => {
  const odd = new Request(`${ORIGIN}/api/reader`, {
    method: "POST",
    headers: { origin: ORIGIN },
    body: "null",
  });
  assert.equal((await reader(odd, context)).status, 201);
});

test("deleting a person takes their Google account and email from every browser", async () => {
  const visitor = await google();
  await linkGoogle(visitor);
  const { cookie } = await linkGoogle(visitor);
  const note = { message: "Hi", asVisitor: "yes" };
  await send("/api/guestbook/sign", note, { cookie: `${visitor}; ${cookie}` });
  const [{ id }] = await listReaders();
  assert.equal((await studio("DELETE", "readers", { id })).status, 200);
  assert.deepEqual(await keys(), []);
  assert.deepEqual((await (await studio("GET", "contacts")).json()).contacts, []);
});

test("Google is only linked for someone signed in, from this site, whose browser allows it", async () => {
  const visitor = await google();
  assert.equal((await linkGoogle(visitor, { "sec-gpc": "1" })).status, 409);
  assert.equal((await linkGoogle(visitor, { origin: "https://evil.test" })).status, 403);
  assert.deepEqual(await keys(), []);
});

test("a link made while someone is being forgotten doesn't stay", async () => {
  for (let round = 0; round < 5; round++) {
    const cookie = await sayYes();
    const forget = request("DELETE", "/api/reader", undefined, { cookie });
    const id = cookie.split("=")[1];
    await Promise.all([openRemembered(context).linkAccount(id, ada), reader(forget, context)]);
    assert.deepEqual(await keys(), []);
  }
});
