/** How apps connect to my private server, and what happens when they lie about who they are. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mock, test } from "node:test";
import mcp from "../netlify/functions/mcp.mts";
import oauth from "../netlify/functions/oauth.mts";
import connections from "../netlify/functions/studio-connections.mts";
import { openBlog } from "../netlify/lib/posts/posts.ts";
import {
  call,
  connect,
  contextFor,
  ORIGIN,
  READY,
  signIn,
  trade,
  useTool,
} from "./helpers/studio.ts";

test("a connection for drafts only can't publish", async () => {
  const { trade } = await connect(await signIn(), false);
  const token = (await trade()).data.access_token;
  const { data } = await useTool(token, "create_draft", READY);
  const { id, version } = data;
  const { failed } = await useTool(token, "publish_post", { id, version });
  assert.equal(failed, true);
  assert.deepEqual(await openBlog(contextFor()).list(), []);
});

test("a code works once, and only for whoever asked for it", async () => {
  const cookie = await signIn();
  const { trade } = await connect(cookie);
  assert.equal((await trade({ code_verifier: "guess" })).status, 400);
  assert.equal((await trade({ redirect_uri: "http://localhost:1/callback" })).status, 400);
  assert.equal((await trade()).status, 200);
  assert.equal((await trade()).status, 400);
});

test("an app that doesn't say who it is can only be Claude", async () => {
  const cookie = await signIn();
  for (const address of [
    "https://evil.test/api/mcp/auth_callback",
    "https://claude.ai.evil.test/api/mcp/auth_callback",
    "http://localhost:80@evil.test/callback",
  ]) {
    const register = await call(oauth, "POST", "/oauth/register", {
      body: { redirect_uris: [address] },
    });
    assert.equal(register.status, 400);
    const body = {
      response_type: "code",
      redirect_uri: address,
      code_challenge: "a".repeat(43),
      code_challenge_method: "S256",
      can: ["draft", "publish", "moderate"],
    };
    assert.equal((await call(connections, "POST", "/", { cookie, body })).status, 400);
  }
});

const APP = "https://app.test/oauth/client.json";
const APP_CALLBACK = "https://app.test/callback";

/** Stands in for an app's website. Everything else is fetched as usual. */
function hostApp(metadata: object | string, address = APP) {
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (String(url) !== address) return realFetch(url, options);
    assert.equal(options?.redirect, "error");
    return new Response(typeof metadata === "string" ? metadata : JSON.stringify(metadata));
  });
}

const APP_FILE = { client_id: APP, client_name: "Claude", redirect_uris: [APP_CALLBACK] };

const asking = (changes: object = {}) => ({
  response_type: "code",
  client_id: APP,
  redirect_uri: APP_CALLBACK,
  code_challenge: createHash("sha256").update("secret").digest("base64url"),
  code_challenge_method: "S256",
  can: ["draft"],
  ...changes,
});

test("another app connects by saying who it is, and only it can use the code", async () => {
  hostApp(APP_FILE);
  const cookie = await signIn();
  const query = `?${new URLSearchParams({ client_id: APP, redirect_uri: APP_CALLBACK })}`;
  const params = { id: "app" };
  const { data: app } = await call(connections, "GET", `/${query}`, { cookie, params });
  // It can call itself Claude, so the site it came from is always shown too.
  assert.deepEqual([app.app, app.isClaude, app.host], ["Claude (app.test)", false, "app.test"]);

  const resource = `${ORIGIN}/mcp`;
  const { data } = await call(connections, "POST", "/", { cookie, body: asking({ resource }) });
  const back = new URL(data.url).searchParams;
  assert.equal(back.get("iss"), ORIGIN);
  const form = {
    grant_type: "authorization_code",
    code: back.get("code")!,
    redirect_uri: APP_CALLBACK,
    code_verifier: "secret",
    client_id: APP,
    resource,
  };
  assert.equal((await trade({ ...form, client_id: "https://evil.test/x.json" })).status, 400);
  assert.equal((await trade({ ...form, resource: "https://evil.test/mcp" })).status, 400);
  const { data: tokens } = await trade(form);
  assert.equal(tokens.scope, "read draft");
  const { data: made } = await useTool(tokens.access_token, "create_draft", { title: "Hi" });
  assert.equal(made.editedBy, "Claude (app.test)");

  const renew = { grant_type: "refresh_token", refresh_token: tokens.refresh_token };
  assert.equal((await trade(renew)).status, 400);
  assert.equal((await trade({ ...renew, client_id: APP })).status, 200);
});

test("an app can't send anyone somewhere it didn't list, or be somewhere private", async () => {
  hostApp(APP_FILE);
  const cookie = await signIn();
  const refused = async (changes: object) =>
    assert.equal(
      (await call(connections, "POST", "/", { cookie, body: asking(changes) })).status,
      400,
      JSON.stringify(changes),
    );
  await refused({ redirect_uri: "https://app.test/other" });
  await refused({ redirect_uri: "http://localhost:3000/callback" });
  await refused({ resource: "https://evil.test/mcp" });
  for (const client_id of [
    "https://localhost/x.json",
    "https://127.0.0.1/x.json",
    "https://[::1]/x.json",
    "https://169.254.169.254/latest",
    "https://db.internal/x.json",
    "https://app.test:8443/oauth/client.json",
    "https://user@app.test/oauth/client.json",
    "https://app.test/a/../oauth/client.json",
    "http://app.test/oauth/client.json",
  ]) {
    await refused({ client_id });
  }
});

test("an app's file has to be right, and can't point at a script", async () => {
  const cookie = await signIn();
  for (const [file, redirect_uri] of [
    ["not json", APP_CALLBACK],
    ["x".repeat(30_000), APP_CALLBACK],
    [{ ...APP_FILE, client_id: "https://other.test/x.json" }, APP_CALLBACK],
    // A name that hides or turns round the site's own name, which is shown after it.
    [{ ...APP_FILE, client_name: "Claude\u202E\n\u200B" }, APP_CALLBACK],
    [{ ...APP_FILE, redirect_uris: ["javascript:alert(1)"] }, "javascript:alert(1)"],
    [{ ...APP_FILE, redirect_uris: ["http://app.test/callback"] }, "http://app.test/callback"],
  ] as const) {
    hostApp(file);
    const { status } = await call(connections, "POST", "/", {
      cookie,
      body: asking({ redirect_uri }),
    });
    assert.equal(status, 400);
    mock.restoreAll();
  }
});

test("a program on this computer can listen on any port", async () => {
  const id = "https://claude.ai/oauth/claude-code-client-metadata";
  hostApp(
    { client_id: id, client_name: "Claude Code", redirect_uris: ["http://localhost/callback"] },
    id,
  );
  const cookie = await signIn();
  const ask = (redirect_uri: string) =>
    call(connections, "POST", "/", { cookie, body: asking({ client_id: id, redirect_uri }) });
  assert.equal((await ask("http://localhost:3118/callback")).status, 200);
  assert.equal((await ask("http://localhost:3118/elsewhere")).status, 400);
});

test("Claude's tokens renew, and stop working once disconnected", async () => {
  const cookie = await signIn();
  const { trade: start } = await connect(cookie);
  const first = (await start()).data;
  const renew = (refresh_token: string) => trade({ grant_type: "refresh_token", refresh_token });

  const second = (await renew(first.refresh_token)).data;
  const third = (await renew(second.refresh_token)).data;
  assert.equal((await renew(third.access_token)).status, 400);

  const { data } = await call(connections, "GET", "/", { cookie });
  assert.equal("refresh" in data.connections[0], false);
  const params = { id: data.connections[0].id };
  await call(connections, "DELETE", "/", { cookie, params });
  const { status, headers } = await call(mcp, "POST", "/mcp", { token: third.access_token });
  assert.equal(status, 401);
  assert.match(headers.get("www-authenticate")!, /oauth-protected-resource"$/);
  assert.equal((await renew(third.refresh_token)).status, 400);
});
