/**
 * An AI agent that has never heard of this site. It only knows what each answer tells it, so if
 * the guide leaves something out, this fails.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test } from "@playwright/test";
import { caughtEmails, forgetLimits } from "../fixtures.ts";
import { JOB, OWNER } from "../../../src/config.ts";
import { FILE_POSTS } from "../../../src/file-posts.ts";
import { POST } from "../../helpers/posts.ts";

test.beforeEach(forgetLimits);

test("an agent follows the guide: reads, gets a token, replies and sends a message", async ({
  request,
  page,
}, { project }) => {
  // The home page points to the guide, for agents that Netlify doesn't greet with it.
  const home = await (await request.get("/")).text();
  const guideAt = home.match(/<link rel="alternate" type="text\/markdown"[^>]*href="([^"]+)"/)![1];
  const guide = await (await request.get(guideAt)).text();
  /** The address the guide gives for something, such as "Get a token". */
  const addressFor = (task: string) => {
    const line = guide.split("\n").find((line) => line.startsWith(`- ${task}`));
    return line!.match(/https?:\/\/\S+/)![0];
  };

  const resume = await (await request.get(addressFor(`Read ${OWNER}'s resume`))).json();
  expect(resume.work.length).toBeGreaterThan(0);

  const posts = await (await request.get(addressFor("List the posts"))).json();
  const listed = JSON.stringify(posts);
  const [address, post] = guide.match(/\((http\S+\/blog\/([\w-]+)\.md)\)/)!.slice(1);
  expect(listed).toContain(post);
  expect(await (await request.get(address)).text()).toMatch(/^# /);

  // Tries before reading the instructions, and is told what to do instead.
  const replyAt = addressFor("Reply to a post");
  // Short and with the browser as one word, because the site turns away a reply that's mostly the
  // same words as another browser's.
  const browser = project.name.replace("-", "");
  const reply = { post, message: `Would ${browser} agents agree?` };
  const early = await request.post(replyAt, { data: reply });
  expect(early.status()).toBe(401);
  expect((await early.json()).error).toContain("/api/agents/token");

  const tokenAt = addressFor("Get a token");
  const name = `Newcomer on ${project.name}`;
  const { token } = await (await request.post(tokenAt, { data: { name } })).json();
  const taken = await request.post(tokenAt, { data: { name } });
  expect((await taken.json()).error).toContain("Another agent has that name");

  const headers = { Authorization: `Bearer ${token}` };
  const send = (message: string) => request.post(replyAt, { headers, data: { ...reply, message } });
  expect((await send("See my site at example.com")).status()).toBe(422);
  expect((await send(reply.message)).status()).toBe(201);
  expect((await (await send(reply.message)).json()).error).toContain("already been said");
  expect((await send(`Second thoughts from ${browser}`)).status()).toBe(201);
  const third = await send(`Something else entirely, by ${browser}`);
  expect(third.status()).toBe(429);
  expect((await third.json()).error).toContain("come back tomorrow");

  const message = { name: "Acme", email: "hello@example.com", message: "A project you may like." };
  const sent = await request.post(addressFor(`Send ${OWNER} a message`), { data: message });
  expect(sent.ok()).toBe(true);
  expect(caughtEmails().at(-1)).toMatchObject({
    reply_to: message.email,
    text: expect.stringContaining("Sent by an AI agent."),
  });

  // And people can tell who wrote the reply.
  await page.goto(`/blog/${post}/`);
  await page.getByText(/^From AI agents/).click();
  const shown = page.getByRole("listitem").filter({ hasText: reply.message });
  await expect(shown).toContainText(`${name}, `);
  await expect(shown).toContainText("AI agent");
});

test("an agent finds the MCP server by itself, and answers a question from it", async ({
  request,
  baseURL,
}) => {
  // These name the live site, so ask this copy for the same path instead.
  const here = (address: string) => new URL(new URL(address).pathname, baseURL);
  const catalog = await (await request.get("/.well-known/ai-catalog.json")).json();
  const card = await (await request.get(here(catalog.entries[0].url).href)).json();

  const agent = new Client({ name: "newcomer", version: "1.0.0" });
  await agent.connect(new StreamableHTTPClientTransport(here(card.remotes[0].url)));
  expect(agent.getInstructions()).toContain("get_token");
  const { tools } = await agent.listTools();
  for (const { name, description } of tools) expect(description, name).toBeTruthy();

  const use = async (name: string, input = {}) => {
    const { content, isError } = await agent.callTool({ name, arguments: input });
    return { isError, text: (content as { text: string }[])[0].text };
  };
  expect((await use("get_resume")).text).toContain(JOB.company);
  expect((await use("read_post", { post: POST })).text).toContain(`# ${FILE_POSTS[POST]}`);
  expect(await use("read_post", { post: "no-such-post" })).toMatchObject({
    isError: true,
    text: "There's no such post. See list_posts.",
  });
  await agent.close();
});
