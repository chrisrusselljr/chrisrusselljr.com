/**
 * Browsers, people with passkeys, and apps that act for them, on a local copy of Netlify Blobs. It starts
 * empty for every test in a file that imports this. The passkeys are made up, but what checks them is real.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, mock } from "node:test";
import type { Context } from "@netlify/functions";
import mcp from "../../netlify/functions/mcp.mts";
import oauth from "../../netlify/functions/oauth.mts";
import account from "../../netlify/functions/studio-account.mts";
import connections from "../../netlify/functions/studio-connections.mts";
import people from "../../netlify/functions/studio-people.mts";
import posts from "../../netlify/functions/studio-posts.mts";
import { session } from "../../netlify/lib/accounts/session.ts";
import { startBlobs } from "./blobs.ts";
import { makeKey } from "./passkey.ts";

export const ORIGIN = "https://site.test";
export const PASSWORD = "only-used-in-these-tests";
type Handler = (request: Request, context: Context) => Promise<Response>;

export const contextFor = (params = {}, deploy = "deploy-preview") =>
  ({ deploy: { context: deploy }, params, ip: "1.1.1.1" }) as unknown as Context;

let stopBlobs: () => Promise<void>;
export let emails: { subject: string; text: string }[];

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
export function browser(site = ORIGIN, deploy?: string) {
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

export type Browser = ReturnType<typeof browser>;
type Key = ReturnType<typeof makeKey>;
export const SESSION = "/api/studio/session";
export const askForPasskey = ({ call }: Browser) => call(account, "GET", "/api/studio/challenge");
export const ACCOUNT = "/api/studio/account";

export const usePassword = async ({ call }: Browser, password = PASSWORD) =>
  (await call(session, "POST", SESSION, { password })).status;

export const turnOffPassword = async ({ call }: Browser) =>
  (await call(account, "DELETE", `${ACCOUNT}/password`, undefined, { part: "password" })).status;

export async function addPasskey(me: Browser, key: Key) {
  const params = { part: "passkeys" };
  const { status, data } = await me.call(account, "POST", `${ACCOUNT}/passkeys`, {}, params);
  if (status !== 200) return status;
  const newPasskey = key.create(data.options);
  return (await me.call(account, "POST", `${ACCOUNT}/passkeys`, { newPasskey }, params)).status;
}

export async function signIn(me: Browser, key: Key, quirks = {}) {
  const { data } = await askForPasskey(me);
  return (await me.call(session, "POST", SESSION, { passkey: key.use(data.options, quirks) }))
    .status;
}

export const isIn = async ({ call }: Browser) => (await call(posts, "GET", "/")).status === 200;

export async function invite(owner: Browser, name: string, role: string) {
  const { data } = await owner.call(people, "POST", "/api/studio/people", { name, role });
  return new URL(data.url).hash.slice(1);
}

export async function accept(them: Browser, key: Key, secret: string) {
  const { status, data } = await them.call(session, "POST", SESSION, { invite: secret });
  if (status !== 200) return status;
  const newPasskey = key.create(data.options);
  return (await them.call(session, "POST", SESSION, { newPasskey })).status;
}

/** Me, signed in with a passkey, and with no password any more. */
export async function owner() {
  const me = browser();
  const key = makeKey(ORIGIN);
  assert.equal(await usePassword(me), 200);
  assert.equal(await addPasskey(me, key), 200);
  assert.equal(await signIn(me, key), 200);
  assert.equal(await turnOffPassword(me), 200);
  return { me, key };
}

export const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

export async function trade(fields: Record<string, string>) {
  const form = { grant_type: "authorization_code", redirect_uri: CLAUDE, ...fields };
  const body = new URLSearchParams(form);
  const request = new Request(`${ORIGIN}/oauth/token`, { method: "POST", body });
  const response = await oauth(request, contextFor());
  return { status: response.status, data: await response.json() };
}

const VERIFIER = "v".repeat(43);

/** Lets Claude act for someone, as the connect page does. Returns its code, or the refusal. */
export async function allow(who: Browser, can = ["draft", "publish", "moderate"]) {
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
export async function connect(who: Browser, can?: string[]) {
  const { status, data, trade } = await allow(who, can);
  const tokens = (await trade()).data;
  return { status, data, trade, token: tokens.access_token, refresh: tokens.refresh_token };
}

/** Asks for something as an app would, or returns the status it was refused with. */
export async function askMcp(token: string, method: string, params = {}) {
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
export async function tools(token: string) {
  const result = await askMcp(token, "tools/list");
  if (typeof result === "number") return result as never;
  return result.tools.map(({ name }: { name: string }) => name) as string[];
}

export const makeToken = (who: Browser, changes = {}) =>
  who.call(
    connections,
    "POST",
    "/api/studio/connections/token",
    { name: "Backup script", can: ["draft"], days: 30, ...changes },
    { id: "token" },
  );
