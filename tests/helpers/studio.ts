/**
 * The studio's functions on a local copy of Netlify Blobs, which starts empty for every test in a file
 * that imports this. Requests come from me, or from Claude once it's connected.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, mock } from "node:test";
import type { Context } from "@netlify/functions";
import mcp from "../../netlify/functions/mcp.mts";
import oauth from "../../netlify/functions/oauth.mts";
import connections from "../../netlify/functions/studio-connections.mts";
import posts from "../../netlify/functions/studio-posts.mts";
import { startBlobs } from "./blobs.ts";
import { signInAs } from "./passkey.ts";

export const ORIGIN = "https://site.test";
const PASSWORD = "only-used-in-these-tests";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
export const READY = { title: "Hi", slug: "hi", description: "A post.", body: "Hello." };
type Handler = (request: Request, context: Context) => Promise<Response>;

/** The parts of Netlify's context that the functions read. */
export const contextFor = (params = {}, deploy = "deploy-preview") =>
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

export async function call(handler: Handler, method: string, path: string, options: Call = {}) {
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

export const signIn = () => signInAs("owner", contextFor());

/** Saves a draft that's ready to publish. */
export async function draft(cookie: string, changes: object = READY) {
  const { data } = await call(posts, "POST", "/", { cookie });
  const params = { id: data.post.id };
  const body = { version: data.version, changes };
  return (await call(posts, "PUT", "/", { cookie, params, body })).data;
}

export function act(
  cookie: string,
  saved: { post: { id: string }; version: string },
  action: string,
) {
  const params = { id: saved.post.id, action };
  return call(posts, "POST", "/", { cookie, params, body: { version: saved.version } });
}

/** Goes through the same steps Claude does, and returns its tokens. */
export async function connect(cookie: string, canPublish = true) {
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

export const trade = (form: Record<string, string>) =>
  call(oauth, "POST", "/oauth/token", { body: new URLSearchParams(form) });

export async function useTool(token: string, name: string, args: object = {}) {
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
export async function claude(canPublish = true) {
  const { trade } = await connect(await signIn(), canPublish);
  const token = (await trade()).data.access_token;
  return (name: string, args: object = {}) => useTool(token, name, args);
}

/** Approves a post for Claude to publish later, as I would, and returns the version that apps can publish. */
export async function approve(id: string): Promise<string> {
  const cookie = await signIn();
  const { data } = await call(posts, "GET", "/", { cookie, params: { id } });
  const { status, data: approved } = await act(cookie, data, "approve");
  assert.equal(status, 200, approved.error);
  return approved.version;
}
