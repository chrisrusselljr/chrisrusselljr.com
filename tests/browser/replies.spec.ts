import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signIn } from "./fixtures.ts";
import { POST } from "../helpers/posts.ts";

test("I look after replies from the studio", async ({ page, request, baseURL }, { project }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  const post = POST;
  const [person, agent] = [`Ada on ${project.name}`, `Bot on ${project.name}`];
  // HTML has to show as text, and never run.
  const message = `Good point from ${project.name} <img src=x onerror="document.title='hacked'">`;
  const headers = { origin: baseURL! };

  await request.post("/api/reply", { headers, data: { post, name: person, message } });
  const { token } = await (
    await request.post("/api/agents/token", { data: { name: agent } })
  ).json();
  await request.post("/api/agents/reply", {
    headers: { authorization: `Bearer ${token}` },
    data: { post, message: `${project.name} agents disagree` },
  });

  await signIn(page, "/studio/replies/");
  const row = (text: string) =>
    page.locator("#latest > li, #agents > li").filter({ hasText: text });
  await expect(row(message)).toContainText(person);
  await expect(row(message).getByRole("link")).toHaveAttribute("href", `/blog/${post}/#replies`);
  await expect(page).toHaveTitle(/^Replies/);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.setViewportSize(size);

  page.on("dialog", (dialog) => dialog.accept());
  await row(message).getByRole("button", { name: "Delete" }).click();
  await expect(row(message)).toHaveCount(0);

  await row(agent).getByRole("button", { name: "Block" }).click();
  await expect(row(agent)).toHaveCount(1); // its reply is gone, and the agent itself stays listed
  await expect(row(agent)).toContainText("Blocked");

  const choice = page.getByLabel("Who can reply");
  await choice.selectOption("People only");
  await expect(page.locator("#toast")).toContainText("Saved");
  const refused = await request.post("/api/agents/token", { data: { name: `${agent} again` } });
  expect(refused.status()).toBe(403);
  await page.reload();
  await expect(choice).toHaveValue("people");

  // The other tests share these settings.
  await choice.selectOption("People and AI agents");
  await expect(page.locator("#toast")).toContainText("Saved");
});

test("I see who's waiting, fix what my Claude suggested, and answer", async ({
  page,
  request,
  baseURL,
}, { project }) => {
  test.slow();
  const name = `Grace on ${project.name}`;
  const message = `A question from ${project.name}`;
  const headers = { origin: baseURL! };
  await signIn(page, "/studio/replies/");
  const choice = page.getByLabel("Who can reply");
  await choice.selectOption("People and AI agents");
  await expect(page.locator("#toast")).toContainText("Saved");
  await request.post("/api/reply", { headers, data: { post: POST, name, message } });
  await page.reload();

  const row = page.locator("#waiting > li").filter({ hasText: message });
  const field = row.getByLabel("Your reply");
  await field.fill("My answer, not done yet");
  await field.blur();
  await expect(row.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue("My answer, not done yet");
  const { violations } = await new AxeBuilder({ page }).include("#comments").analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize(size);

  await row.getByRole("button", { name: "Done with" }).click();
  await expect(row).toHaveCount(0);
  await page.locator("#finished summary").click();
  const done = page.locator("#done > li").filter({ hasText: message });
  await done.getByRole("button", { name: "Put back" }).click();
  await field.fill(`My answer to ${project.name}`);
  await row.getByRole("button", { name: "Post reply" }).click();
  await expect(page.locator("#toast")).toContainText("Your reply is up.");
  await expect(row).toHaveCount(0);
  await expect(page.locator("#latest")).toContainText(message);
});
