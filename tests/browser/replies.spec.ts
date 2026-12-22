import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { PASSWORD } from "./fixtures.ts";

test("I look after replies from the studio", async ({ page, request, baseURL }, { project }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  const post = "empowerment";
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

  await page.goto("/studio/replies/");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/studio/replies/");
  const row = (text: string) => page.getByRole("listitem").filter({ hasText: text });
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
