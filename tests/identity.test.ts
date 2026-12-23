/**
 * Telling who sent something: agents that sign their requests, and people who leave an address.
 * The signatures are real, made with a key that only exists in these tests.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Context } from "@netlify/functions";
import { sign } from "web-bot-auth";
import { signerFromJWK } from "web-bot-auth/crypto";
import agentsMcp from "../netlify/functions/agents-mcp.mts";
import agentsSend from "../netlify/functions/agents-send.mts";
import guestbook from "../netlify/functions/guestbook.mts";
import repliesApi from "../netlify/functions/replies.mts";
import studioContacts from "../netlify/functions/studio-contacts.mts";
import studioReplies from "../netlify/functions/studio-replies.mts";
import submit from "../netlify/functions/submit.mts";
import { openAccounts, OWNER_ID } from "../netlify/lib/accounts/accounts.ts";
import { forgetKeys } from "../netlify/lib/agents/signature.ts";
import { buildServer } from "../netlify/lib/studio-tools/index.ts";
import { openGuestbook } from "../netlify/lib/visitors/guestbook.ts";
import { openReplies } from "../netlify/lib/visitors/replies.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { signInAs } from "./helpers/passkey.ts";
import { POST } from "./helpers/posts.ts";

const SITE = "https://www.example.com";
const CHATGPT = "https://chatgpt.com";
const EMAIL = "ada@example.org";
const REPLY = { post: POST, name: "Ada", message: "What about teams?" };
const NOTE = { name: "Ada", message: "Hello!" };

const from = (ip = "1.1.1.1") =>
  ({
    deploy: { context: "deploy-preview" },
    ip,
    params: {},
    waitUntil: (work: Promise<unknown>) => background.push(work),
  }) as unknown as Context;

let background: Promise<unknown>[];
let emails: { text: string; reply_to?: string }[];
let me: string;
/** The addresses that keys were asked for, and what each answers. */
let asked: string[];
let directories: Record<string, () => Response>;
let ours: JsonWebKey;
let stopBlobs: () => Promise<void>;

async function makeKey() {
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  return crypto.subtle.exportKey("jwk", (pair as CryptoKeyPair).privateKey);
}
const publicPart = ({ kty, crv, x }: JsonWebKey) => ({ kty, crv, x });

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = "only-ever-used-in-these-tests";
  process.env.RESEND_API_KEY = "test";
  me = await signInAs("owner", from());
  forgetKeys();

  background = [];
  emails = [];
  asked = [];
  ours = await makeKey();
  directories = { [CHATGPT]: () => Response.json({ keys: [publicPart(ours)] }) };
  mock.method(console, "warn", () => {});
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    const { origin, pathname } = new URL(String(url));
    if (origin === "https://api.resend.com") {
      emails.push(JSON.parse(String(options?.body)));
      return new Response("{}");
    }
    if (origin.startsWith("http://localhost")) return realFetch(url, options);
    assert.equal(pathname, "/.well-known/http-message-signatures-directory");
    asked.push(origin);
    return directories[origin]();
  });
});

afterEach(async () => {
  await Promise.all(background);
  mock.timers.reset();
  mock.restoreAll();
  await stopBlobs();
});

interface Signature {
  key?: JsonWebKey;
  /** The Signature-Agent header, which says whose keys to check it with. */
  agent?: string;
  site?: string;
  created?: number;
  keyid?: string;
}

/** The headers an agent adds to a request to sign it. */
async function signature(path: string, options: Signature = {}) {
  const { key = ours, agent = `sig1="${CHATGPT}"`, site = SITE, created = Date.now() } = options;
  const signer = await signerFromJWK(key);
  const headers = { "Signature-Agent": agent };
  const signed = await sign(new Request(site + path, { method: "POST", headers }), {
    signer: { ...signer, keyid: options.keyid ?? signer.keyid },
    created: new Date(created),
    expires: new Date(created + 60_000),
  });
  return { ...headers, Signature: signed.signature, "Signature-Input": signed.signatureInput };
}

async function send(path: string, body: object, headers = {}, ip?: string) {
  const request = new Request(SITE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const handler = path.startsWith("/api/agents/") ? agentsSend : submit;
  const response = await handler(request, from(ip));
  return { status: response.status, ...(await response.json()) };
}

/** Sends a reply with the page's form, and says who it's shown as coming from. */
async function replyWith(options?: Signature, more = {}) {
  const headers = await signature("/api/reply", options);
  const { reply } = await send("/api/reply", { ...REPLY, ...more }, headers);
  return [reply.kind, reply.verifiedAs];
}

test("an agent that signs its requests is labeled, even when it uses the forms", async () => {
  assert.deepEqual(await replyWith(), ["agent", "ChatGPT"]);
  const shown = await repliesApi(new Request(`${SITE}/api/replies?post=${POST}`), from());
  const [reply] = (await shown.json()).replies;
  assert.deepEqual([reply.kind, reply.verifiedAs], ["agent", "ChatGPT"]);
  assert.match(emails[0].text, /Ada \(an AI agent, verified as ChatGPT\)/);

  const path = "/api/guestbook/sign";
  assert.equal((await send(path, NOTE, await signature(path))).note.verifiedAs, "ChatGPT");

  await send("/api/message", { ...NOTE, email: EMAIL }, await signature("/api/message"));
  assert.match(emails.at(-1)!.text, /Sent by an AI agent, verified as ChatGPT\./);
});

test("a token's replies are only marked as verified when they're signed", async () => {
  const { token } = await send("/api/agents/token", { name: "ChatGPT" });
  const path = "/api/agents/reply";
  const authorization = { Authorization: `Bearer ${token}` };
  await send(path, REPLY, authorization);
  const signed = { ...authorization, ...(await signature(path)) };
  await send(path, { ...REPLY, message: "Something else" }, signed);
  const replies = await openReplies(from()).listFor(REPLY.post);
  assert.deepEqual(
    replies.map(({ verifiedAs }) => verifiedAs),
    [undefined, "ChatGPT"],
  );
});

test("both forms of the header work, and so do key names that aren't fingerprints", async () => {
  assert.deepEqual(await replyWith({ agent: `"${CHATGPT}"` }), ["agent", "ChatGPT"]);

  const google = "https://agent.bot.goog";
  directories[google] = () =>
    Response.json({ keys: [{ kty: "unknown" }, { ...publicPart(ours), kid: "abc" }] });
  const options = { agent: `sig1="${google}"`, keyid: "abc" };
  assert.deepEqual(await replyWith(options, { message: "Something else" }), ["agent", "Google"]);
});

test("nothing is verified without a genuine signature for this site", async () => {
  const person = ["person", undefined];
  const minutes = (n: number) => Date.now() + n * 60_000;
  assert.deepEqual(await replyWith({ key: await makeKey() }), person, "someone else's key");
  assert.deepEqual(await replyWith({ created: minutes(-5) }), person, "expired");
  assert.deepEqual(await replyWith({ created: minutes(5) }), person, "from the future");
  assert.deepEqual(await replyWith({ site: "https://other.example" }), person, "for another site");

  const headers = await signature("/api/reply");
  const changed = { ...headers, "Signature-Agent": 'sig1="https://agent.bot.goog"' };
  directories["https://agent.bot.goog"] = directories[CHATGPT];
  assert.equal((await send("/api/reply", REPLY, changed)).reply.kind, "person", "another company");
  for (const input of ["nonsense", "sig1=()", ""]) {
    const broken = { ...headers, "Signature-Input": input };
    assert.equal((await send("/api/reply", REPLY, broken)).reply.kind, "person", input);
  }
  const claimed = { "Signature-Agent": `"${CHATGPT}"`, "User-Agent": "ChatGPT-User/1.0" };
  assert.equal((await send("/api/reply", REPLY, claimed)).reply.kind, "person", "only a claim");
});

test("a stranger can't make the site fetch an address, or add themselves to the list", async () => {
  const sites = ["https://evil.example", "https://localhost", "https://chatgpt.com.evil.example"];
  for (const site of [...sites, "https://chatgpt.com@evil.example", "https://chatgpt.com/x"]) {
    assert.deepEqual(await replyWith({ agent: `sig1="${site}"` }), ["person", undefined], site);
  }
  assert.deepEqual(asked, []);
});

test("keys are fetched once an hour, and the last ones are used if that fails", async () => {
  await replyWith();
  await replyWith({}, { message: "Second thing" });
  assert.equal(asked.length, 1);

  directories[CHATGPT] = () => new Response("", { status: 500 });
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 61 * 60_000 });
  assert.deepEqual(await replyWith({}, { message: "Third thing" }), ["agent", "ChatGPT"]);
  assert.equal(asked.length, 2);
});

test("if the keys can't be fetched, a signed reply is still accepted, unlabeled", async () => {
  directories[CHATGPT] = () => new Response("<html>", { status: 200 });
  assert.deepEqual(await replyWith(), ["person", undefined]);
});

test("a signing agent can't use a name that belongs to another, even a blocked one", async () => {
  const { token } = await send("/api/agents/token", { name: "Acme Bot" });
  const posing = { ...REPLY, name: "acme bot." };
  assert.equal((await send("/api/reply", posing, await signature("/api/reply"))).status, 409);
  const replies = openReplies(from());
  await replies.blockAgent((await replies.findAgent(token))!.id);
  assert.equal((await send("/api/reply", posing, await signature("/api/reply"))).status, 409);
  assert.deepEqual(await replies.listFor(REPLY.post), []);
});

test("a signing agent follows the rules for agents", async () => {
  const headers = () => signature("/api/reply");
  assert.equal((await send("/api/reply", REPLY, await headers())).status, 201);
  assert.equal((await send("/api/reply", REPLY, await headers())).status, 409);
  for (let n = 2; n <= 10; n++) {
    const reply = { ...REPLY, message: `one${n} two${n}` };
    assert.equal((await send("/api/reply", reply, await headers(), `2.2.2.${n}`)).status, 201);
  }
  const more = { ...REPLY, message: "Another" };
  assert.equal((await send("/api/reply", more, await headers(), "3.3.3.3")).status, 429);

  await openReplies(from()).setWhoMayReply("people");
  assert.equal((await send("/api/reply", more, await headers())).status, 403);
  assert.equal((await send("/api/reply", more)).status, 201);
});

async function contacts(method = "GET", body?: object, headers = {}) {
  const request = new Request(`${SITE}/api/studio/contacts`, {
    method,
    headers: { Cookie: me, Origin: SITE, ...headers },
    body: body && JSON.stringify(body),
  });
  const response = await studioContacts(request, from());
  return { status: response.status, ...(await response.json()) };
}

/** Leaves an address with a note and with a reply, and returns their ids. */
async function leaveAddresses() {
  const { note } = await send("/api/guestbook/sign", { ...NOTE, email: EMAIL });
  const { reply } = await send("/api/reply", { ...REPLY, email: EMAIL });
  return { note, reply };
}

test("I can see who left an address, and answer their email", async () => {
  await leaveAddresses();
  const found = (await contacts()).contacts;
  assert.deepEqual(
    found.map((contact: Record<string, string>) => [contact.source, contact.email, contact.name]),
    [
      ["replies", EMAIL, "Ada"],
      ["guestbook", EMAIL, "Ada"],
    ],
  );
  assert.deepEqual(
    emails.map((email) => email.reply_to),
    [EMAIL, EMAIL],
  );
});

test("an address is never shown to anyone else, or to an AI agent", async () => {
  const left = await leaveAddresses();
  const read = (response: Promise<Response>) => response.then((answer) => answer.text());
  const places = {
    "the answers to the forms": JSON.stringify(left),
    "the guestbook": await read(guestbook(new Request(`${SITE}/api/guestbook`), from())),
    replies: await read(repliesApi(new Request(`${SITE}/api/replies?post=${REPLY.post}`), from())),
    "the studio's list of replies": await read(
      studioReplies(new Request(SITE, { headers: { Cookie: me } }), from()),
    ),
    "visiting agents": await callTool("read_replies", { post: REPLY.post }),
    "my own Claude, for notes": await callMine("list_guestbook_notes"),
    "my own Claude, for replies": await callMine("list_replies"),
  };
  for (const [place, text] of Object.entries(places)) {
    assert.ok(text.includes("Ada"), `${place} should show the name`);
    assert.ok(!text.includes(EMAIL), `${place} shows the address`);
  }

  assert.equal((await contacts("GET", undefined, { Cookie: "" })).status, 401);
  // An admin can delete the note, but the address was only left for me.
  const admin = { Cookie: await signInAs("admin", from(), "Sam") };
  assert.equal((await contacts("GET", undefined, admin)).status, 403);
  assert.equal((await contacts("DELETE", {}, admin)).status, 403);
  assert.equal((await contacts("DELETE", {}, { Origin: "https://evil.example" })).status, 403);
});

test("deleting a note or reply deletes the address, and I can delete just the address", async () => {
  const { note, reply } = await leaveAddresses();
  await contacts("DELETE", { source: "guestbook", id: note.id });
  assert.equal((await openGuestbook(from()).list(10)).length, 1);
  assert.equal((await contacts()).contacts.length, 1);

  await openReplies(from()).remove(reply.id);
  assert.deepEqual((await contacts()).contacts, []);
  assert.deepEqual(await openReplies(from()).listAddresses(), []);
});

test("an address is optional, but it has to be one", async () => {
  for (const email of ["nope", "a@b", "a@b.com, c@d.com", `${"a".repeat(200)}@b.com`]) {
    assert.equal((await send("/api/guestbook/sign", { ...NOTE, email })).status, 400, email);
    assert.equal((await send("/api/reply", { ...REPLY, email })).status, 400, email);
  }
  assert.equal((await send("/api/guestbook/sign", { ...NOTE, email: "  " })).status, 201);
  assert.deepEqual((await contacts()).contacts, []);
  assert.equal(emails[0].reply_to, undefined);
});

type Answer = { content: { text?: string }[] };

/** Uses a tool the way a visiting agent does. */
async function callTool(name: string, input: object) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/agents/mcp`), {
      fetch: (url, init) => agentsMcp(new Request(url, init), from()),
    }),
  );
  const answer = await client.callTool({ name, arguments: { ...input } });
  await client.close();
  return (answer as Answer).content[0].text!;
}

/** Uses a tool of my private server. */
async function callMine(name: string) {
  const person = (await openAccounts(from()).get(OWNER_ID))!;
  const { InMemoryTransport } = await import("@modelcontextprotocol/client");
  const [mine, its] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await buildServer(from(), SITE, { id: "x", person, app: "Claude", can: ["moderate"] }).connect(
    its,
  );
  await client.connect(mine);
  const answer = await client.callTool({ name, arguments: {} });
  await client.close();
  return (answer as Answer).content[0].text!;
}
