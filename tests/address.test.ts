/** Whose address a function goes by, when Netlify's own server is the one that calls it. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { Context } from "@netlify/functions";
import passAddress, { config as passing } from "../netlify/edge-functions/pass-address.ts";
import agentsMcp, { config as mcp } from "../netlify/functions/agents-mcp.mts";
import { config as agentsSend } from "../netlify/functions/agents-send.mts";
import footfall, { config as counter } from "../netlify/functions/footfall.mts";
import { config as reader } from "../netlify/functions/reader.mts";
import submit, { config as submitting } from "../netlify/functions/submit.mts";
import { ADDRESS_HEADER, withAddress } from "../netlify/lib/http/address.ts";
import { startBlobs } from "./helpers/blobs.ts";

const ORIGIN = "https://site.test";
const FOOTFALL = "https://footfall.test";
const SETTINGS = {
  FOOTFALL_URL: FOOTFALL,
  FOOTFALL_SEND_KEY: "a-key-that-only-sends",
  FOOTFALL_OWNER_KEY: "a-key-that-reads-and-changes",
  GUESTBOOK_KEY: "only-ever-used-in-these-tests",
  RESEND_API_KEY: "test",
};
/** What context.ip is in a function when something was sent. */
const NETLIFY = "54.82.63.17";
const onServer = { deploy: { context: "production" }, ip: NETLIFY, geo: {} } as unknown as Context;

let stopBlobs: () => Promise<void>;
let counted: string[];

beforeEach(async () => {
  stopBlobs = await startBlobs();
  Object.assign(process.env, SETTINGS);
  counted = [];
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (String(url).startsWith("https://api.resend.com/")) return new Response("{}");
    if (!String(url).startsWith(FOOTFALL)) return realFetch(url, options);
    counted.push(JSON.parse(String(options?.body)).visitor.address);
    return new Response(null, { status: 204 });
  });
});

afterEach(async () => {
  mock.restoreAll();
  for (const name of Object.keys(SETTINGS)) delete process.env[name];
  await stopBlobs();
});

type Handler = (request: Request, context: Context) => Promise<Response>;

/** Sends something the way Netlify does: past the edge function, then on from a server of its own. */
async function sendFrom(
  address: string,
  handler: Handler,
  path: string,
  body: object,
  headers: Record<string, string> = {},
) {
  const request = new Request(ORIGIN + path, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const next = (passedOn: Request) => handler(passedOn, onServer);
  return passAddress(request, { ip: address, next } as never) as unknown as Promise<Response>;
}

const view = { events: [{ kind: "view", name: "/" }] };

test("Footfall is told each visitor's own address, and not the server's", async () => {
  await sendFrom("203.0.113.7", footfall, "/api/footfall", view);
  await sendFrom("198.51.100.4", footfall, "/api/footfall", view);
  assert.deepEqual(counted, ["203.0.113.7", "198.51.100.4"]);
});

test("one visitor's daily limit isn't used up by another", async () => {
  const sign = (address: string, number: number) => {
    const note = { name: "Ada", message: `A kind word, number ${number}` };
    return sendFrom(address, submit, "/api/guestbook/sign", note);
  };
  const statuses = [];
  for (let number = 1; number <= 6; number++) {
    statuses.push((await sign(`203.0.113.${number}`, number)).status);
  }
  assert.deepEqual(statuses, Array(6).fill(201));
  for (let number = 7; number <= 10; number++) await sign("203.0.113.1", number);
  assert.equal((await sign("203.0.113.1", 11)).status, 429, "but their own can be");
});

test("an agent that connects is counted under its own address", async () => {
  const waiting: Promise<unknown>[] = [];
  const context = { ...onServer, waitUntil: (work: Promise<unknown>) => waiting.push(work) };
  const hello = { jsonrpc: "2.0", id: 1, method: "initialize", params: {} };
  await sendFrom(
    "203.0.113.7",
    (request) => agentsMcp(request, context as unknown as Context),
    "/agents/mcp",
    hello,
  );
  await Promise.all(waiting);
  assert.deepEqual(counted, ["203.0.113.7"]);
});

test("nobody can choose the address they go by", async () => {
  const forged = { [ADDRESS_HEADER]: "6.6.6.6" };
  await sendFrom("203.0.113.7", footfall, "/api/footfall", view, forged);
  assert.deepEqual(counted, ["203.0.113.7"]);
  // Nothing replaces the header when a page is only read.
  const reading = new Request(ORIGIN, { headers: forged });
  assert.equal(withAddress(reading, onServer).ip, NETLIFY);
});

test("the address is passed to every function that goes by it", () => {
  const isPassed = (path: string) =>
    [passing.path]
      .flat()
      .some((pattern) => new URLPattern({ pathname: pattern }).test({ pathname: path }));
  const paths = [mcp, agentsSend, counter, reader, submitting].flatMap(
    ({ path }) => path as string[],
  );
  // Signing in has no daily limit.
  const missing = paths.filter((path) => path !== "/api/studio/session" && !isPassed(path));
  assert.deepEqual(missing, []);
});
