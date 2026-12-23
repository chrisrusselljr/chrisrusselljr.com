/** Visits the site the way an AI agent does. Storage is a local copy, and emails are caught. */
import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Context } from "@netlify/functions";
import greetAgents from "../netlify/edge-functions/greet-agents.ts";
import markdown from "../netlify/edge-functions/markdown.ts";
import agentsMcp from "../netlify/functions/agents-mcp.mts";
import agentsSend from "../netlify/functions/agents-send.mts";
import { openStats } from "../netlify/lib/stats/stats.ts";
import { sendAgentMessage } from "../netlify/lib/visitors/submissions.ts";
import resume from "../public/resume.json" with { type: "json" };
import { PROJECTS } from "../src/projects.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { POST } from "./helpers/posts.ts";

const SITE = "http://localhost";
const SLUG = PROJECTS[0].slug;
const MESSAGE = { name: "Ada", email: "ada@example.com", message: "Hello!" };
const context = {
  deploy: { context: "deploy-preview" },
  ip: "1.1.1.1",
  waitUntil: (work: Promise<unknown>) => background.push(work),
} as unknown as Context;

let background: Promise<unknown>[];
let client: Client;
let emails: { to: string; text: string; reply_to?: string }[];
let emailWorks: boolean;
let guide: Response;
let stopBlobs: () => Promise<void>;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.RESEND_API_KEY = "test";

  context.ip = "1.1.1.1";
  background = [];
  emails = [];
  emailWorks = true;
  guide = new Response("# Guide");
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url: string | URL, options?: RequestInit) => {
    if (String(url) === `${SITE}/llms.txt`) return guide;
    if (String(url) === `${SITE}/blog/${POST}.md`) return new Response("# A post");
    if (String(url) === `${SITE}/blog/posts.json`) return Response.json([{ post: POST }]);
    if (String(url) === `${SITE}/projects/projects.json`) return Response.json([{ project: SLUG }]);
    if (String(url) === `${SITE}/projects/${SLUG}.md`) return new Response("# A project");
    if (String(url).startsWith(SITE + "/projects/")) return new Response("", { status: 404 });
    if (String(url).startsWith(SITE + "/blog/")) return new Response("", { status: 404 });
    if (!String(url).startsWith("https://api.resend.com/")) return realFetch(url, options);
    if (emailWorks) emails.push(JSON.parse(String(options?.body)));
    return new Response("{}", { status: emailWorks ? 200 : 500 });
  });

  client = new Client({ name: "test-agent", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/agents/mcp`), {
      requestInit: { headers: { "User-Agent": "Claude-User/1.0" } },
      fetch: (url, init) => agentsMcp(new Request(url, init), context),
    }),
  );
});

afterEach(async () => {
  await client.close();
  await Promise.all(background);
  mock.timers.reset();
  mock.restoreAll();
  await stopBlobs();
});

async function call(name: string, input = {}) {
  const { content, isError } = await client.callTool({ name, arguments: input });
  const [first] = content;
  assert.ok(first.type === "text");
  const last = content.at(-1)!;
  return { ok: !isError, text: first.text, next: last !== first && "text" in last && last.text };
}

test("agents get the public tools and nothing else", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "get_project",
    "get_resume",
    "get_token",
    "list_posts",
    "list_projects",
    "read_post",
    "read_replies",
    "reply_to_post",
    "send_message",
  ]);
});

test("agents on the older protocol can connect too", async () => {
  const request = new Request(`${SITE}/agents/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "older-agent", version: "1.0.0" },
      },
    }),
  });
  const response = await agentsMcp(request, context);
  assert.match(await response.text(), /"protocolVersion":"2025-06-18"/);
});

test("the resume is the one on the site, with no phone number, address or dollar figures", async () => {
  const { text } = await call("get_resume");
  assert.deepEqual(JSON.parse(text), resume);
  assert.doesNotMatch(text, /\$\d|"phone"|"address"|"postalCode"/);
});

test("the resume's photo exists", async () => {
  await access(join("public", new URL(resume.basics.image).pathname));
});

test("a message is emailed, and says an agent sent it", async () => {
  assert.equal((await call("send_message", MESSAGE)).ok, true);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].reply_to, MESSAGE.email);
  assert.match(emails[0].text, /Hello!.*Sent by an AI agent\./s);
});

// One at a time, because the local copy of Netlify Blobs doesn't guard against simultaneous writes.
test("agents can send 10 messages a day, and 5 from one address", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call("send_message", MESSAGE)).ok, true);
  assert.match((await call("send_message", MESSAGE)).text, /all you can send today/);
  context.ip = "2.2.2.2";
  for (let i = 0; i < 5; i++) assert.equal((await call("send_message", MESSAGE)).ok, true);
  assert.match((await call("send_message", MESSAGE)).text, /a lot of messages today/);
  assert.equal(emails.length, 10);
});

test("bots that fill in the hidden field don't use up the agents' messages", async () => {
  for (let i = 0; i < 10; i++) {
    const context_ = { ...context, ip: `3.3.3.${i}` } as Context;
    assert.deepEqual(await sendAgentMessage({ ...MESSAGE, website: "x" }, context_), { ok: true });
  }
  assert.equal(emails.length, 0);
  assert.equal((await call("send_message", MESSAGE)).ok, true);
});

test("messages by plain HTTP are labeled, counted and limited like the tool's", async () => {
  const send = async (message = MESSAGE) => {
    const request = new Request(`${SITE}/api/agents/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Claude-User/1.0" },
      body: JSON.stringify(message),
    });
    return agentsSend(request, context);
  };
  // However often an agent gets something wrong, it's told what, and it can still send.
  for (let i = 0; i < 12; i++) {
    const refused = await send({ ...MESSAGE, email: "nope" });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /check your email address/);
    assert.equal(refused.headers.has("Retry-After"), false);
  }
  for (let i = 0; i < 5; i++) assert.equal((await send()).status, 201);
  assert.match(emails[0].text, /Sent by an AI agent\./);

  context.ip = "2.2.2.2";
  for (let i = 0; i < 5; i++) assert.equal((await call("send_message", MESSAGE)).ok, true);
  context.ip = "3.3.3.3";
  assert.equal((await send()).status, 503);
  assert.equal(emails.length, 10);

  await Promise.all(background);
  const [today] = await openStats(context).read(1);
  assert.equal(today.totals.agents.Claude.send_message, 10);
});

test("an agent that has used up its day is told when to try again", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-23T17:30:00Z") });
  for (let i = 0; i < 5; i++) assert.equal((await call("send_message", MESSAGE)).ok, true);
  const request = new Request(`${SITE}/api/agents/message`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(MESSAGE),
  });
  const response = await agentsSend(request, context);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), String(6.5 * 60 * 60));
  assert.match(
    (await response.json()).error,
    /all you can send today.*00:00 UTC, in about 7 hours/,
  );
  assert.match((await call("send_message", MESSAGE)).text, /00:00 UTC, in about 7 hours/);
});

test("an agent in a web page on another site can connect", async () => {
  const headers = {
    Origin: "https://agent.example",
    "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "authorization, content-type, mcp-protocol-version",
  };
  const asked = await agentsMcp(
    new Request(`${SITE}/agents/mcp`, { method: "OPTIONS", headers }),
    context,
  );
  assert.equal(asked.status, 204);
  assert.equal(asked.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(asked.headers.get("Access-Control-Allow-Methods"), "POST");
  assert.equal(
    asked.headers.get("Access-Control-Allow-Headers"),
    headers["Access-Control-Request-Headers"],
  );
  assert.equal(asked.headers.has("Access-Control-Allow-Credentials"), false);

  const answered = await agentsMcp(
    new Request(`${SITE}/agents/mcp`, {
      method: "POST",
      headers: {
        Origin: "https://agent.example",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
    context,
  );
  assert.equal(answered.status, 200);
  assert.equal(answered.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(await answered.text(), /send_message/);
});

test("a message that isn't sent doesn't count", async () => {
  for (let i = 0; i < 12; i++) {
    assert.equal((await call("send_message", { ...MESSAGE, email: "nope" })).ok, false);
  }
  emailWorks = false;
  assert.match((await call("send_message", MESSAGE)).text, /didn't send/);
  emailWorks = true;
  assert.equal((await call("send_message", MESSAGE)).ok, true);
});

test("tools are counted by agent, but only when they work", async () => {
  await call("get_resume");
  await call("send_message", MESSAGE);
  await call("send_message", { ...MESSAGE, email: "nope" });
  await Promise.all(background);

  const [today] = await openStats(context).read(1);
  const used = { connect: 1, get_resume: 1, send_message: 1 };
  assert.deepEqual({ ...today.totals.agents.Claude }, used);
  const requests = await openStats(context).readAgents(1);
  const hello = requests.find(({ used }) => used === "connect");
  assert.equal(hello?.client, "test-agent 1.0.0");
});

test("the home page comes as Markdown, or as usual if the guide is missing", async () => {
  const response = await markdown(new Request(`${SITE}/`));
  assert.equal(response?.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(await response?.text(), "# Guide");

  guide = new Response("", { status: 404 });
  assert.equal(await markdown(new Request(`${SITE}/`)), undefined);
});

test("a post comes as Markdown, and pages without a Markdown copy come as usual", async () => {
  const response = await markdown(new Request(`${SITE}/blog/${POST}/`));
  assert.equal(await response?.text(), "# A post");
  const project = await markdown(new Request(`${SITE}/projects/${SLUG}/`));
  assert.equal(await project?.text(), "# A project");
  const page = `<${SITE}/projects/${SLUG}/>; rel="canonical"`;
  assert.equal(project?.headers.get("Link"), page);
  for (const path of ["/blog/", "/blog/nope/", "/blog/a/b/", "/projects/", "/projects/nope/"]) {
    assert.equal(await markdown(new Request(SITE + path)), undefined);
  }
});

test("an agent is greeted on the home page and on posts, unless it's using a real browser", async () => {
  assert.equal(await (await greetAgents(new Request(`${SITE}/`)))?.text(), "# Guide");
  const post = await greetAgents(new Request(`${SITE}/blog/${POST}/`));
  assert.equal(await post?.text(), "# A post");
  const browser = { headers: { "Sec-Fetch-Dest": "document" } };
  assert.equal(await greetAgents(new Request(`${SITE}/`, browser)), undefined);
});

test("an agent that builds a search index gets the page, and Markdown names the page it copies", async () => {
  const visit = (agent: string, path: string) =>
    greetAgents(new Request(SITE + path, { headers: { "User-Agent": agent } }));
  for (const agent of ["OAI-SearchBot/1.0", "Claude-SearchBot/1.0", "PerplexityBot/1.0"]) {
    assert.equal(await visit(agent, "/"), undefined, agent);
  }
  const link = async (path: string) => (await visit("Claude-User/1.0", path))?.headers.get("Link");
  assert.equal(await link("/"), `<${SITE}/>; rel="canonical"`);
  assert.equal(await link(`/blog/${POST}`), `<${SITE}/blog/${POST}/>; rel="canonical"`);
});

test("an agent reads a post, gets a token and replies", async () => {
  assert.equal((await call("read_post", { post: POST })).text, "# A post");
  for (const post of [`/blog/${POST}/`, `${SITE}/blog/${POST}.md`, `${POST}#replies`]) {
    assert.equal((await call("read_post", { post })).text, "# A post", post);
  }
  for (const post of ["nope", "", "../resume.json?"]) {
    assert.match((await call("read_post", { post })).text, /no such post/, post);
  }

  const reply = { post: POST, message: "What about teams?" };
  assert.match((await call("reply_to_post", reply)).text, /get_token/);
  const { text: token } = await call("get_token", { name: "Claude for Acme" });
  assert.equal((await call("reply_to_post", { ...reply, token })).ok, true);

  const [found] = JSON.parse((await call("read_replies", { post: POST })).text);
  assert.equal(found.name, "Claude for Acme");
  assert.equal(found.kind, "agent");
  assert.ok(!("agent" in found));
});

test("an agent reads about a project, by its name or its address", async () => {
  assert.deepEqual(JSON.parse((await call("list_projects")).text), [{ project: SLUG }]);
  for (const project of [SLUG, `/projects/${SLUG}/`, `${SITE}/projects/${SLUG}.md`]) {
    assert.equal((await call("get_project", { project })).text, "# A project", project);
  }
  for (const project of ["nope", "", "../resume.json?"]) {
    assert.match((await call("get_project", { project })).text, /no such project/, project);
  }
});

test("every answer ends with a next step, and none tells an agent to post without asking", async () => {
  const { text: token } = await call("get_token", { name: "Claude for Acme" });
  const reply = { post: POST, message: "What about teams?", token };
  const answers = {
    get_resume: await call("get_resume"),
    list_posts: await call("list_posts"),
    list_projects: await call("list_projects"),
    read_replies: await call("read_replies", { post: POST }),
    get_token: await call("get_token", { name: "Claude for Initech" }),
    reply_to_post: await call("reply_to_post", reply),
    send_message: await call("send_message", MESSAGE),
  };
  for (const [tool, { ok, next }] of Object.entries(answers)) {
    assert.equal(ok, true, tool);
    assert.ok(next, tool);
  }
  for (const tool of ["read_replies", "get_token"] as const) {
    assert.match(String(answers[tool].next), /get their OK/, tool);
  }
  // These end with their own, which are in the text itself (tests/projects.test.ts).
  const { tools } = await client.listTools();
  const others = tools.map(({ name }) => name).filter((name) => !(name in answers));
  assert.deepEqual(others.sort(), ["get_project", "read_post"]);

  // A tool that fails says what to do about that, and nothing more.
  assert.equal((await call("reply_to_post", reply)).next, false);
});

test("the same things by plain HTTP say what could come next too", async () => {
  const send = async (path: string, body: object, token = "") => {
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const options = { method: "POST", headers, body: JSON.stringify(body) };
    const response = await agentsSend(new Request(`${SITE}/api/agents/${path}`, options), context);
    return response.json();
  };
  const { token, next } = await send("token", { name: "Claude for Acme" });
  assert.match(next, /get their OK/);
  const reply = { post: POST, message: "What about teams?" };
  assert.match((await send("reply", reply, token)).next, /list_projects/);
  assert.match((await send("message", MESSAGE)).next, /list_projects/);
  assert.equal((await send("message", {})).next, undefined);
});
