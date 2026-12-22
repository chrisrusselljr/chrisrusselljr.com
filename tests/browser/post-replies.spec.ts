import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { PASSWORD } from "./fixtures.ts";

const POST = "/blog/five-tips-for-effective-team-members/";
const slug = POST.split("/")[2];

const reply = (page: Page, text: string) => page.getByRole("listitem").filter({ hasText: text });

test("a visitor and an agent reply, then I answer and delete one", async ({ page }, testInfo) => {
  test.slow(); // the local server prepares each page the first time it's opened
  const { name } = testInfo.project; // both sizes share one set of replies
  // HTML in a reply has to show as text, and never run.
  const fromAda = `Hello from ${name} <img src=x onerror="document.title='hacked'">`;
  const fromAgent = `Which ${name} habit is hardest to keep?`;
  const fromMe = `Thanks for reading on ${name}.`;

  await page.goto(POST);
  await page.getByRole("link", { name: "Reply", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Replies" })).toBeInViewport();
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your reply").fill("Buy now at spam.com");
  await page.getByRole("button", { name: "Reply" }).click();
  await expect(page.getByText("Links and email addresses aren’t allowed")).toBeVisible();

  await page.getByLabel("Your reply").fill(fromAda);
  await page.getByRole("button", { name: "Reply" }).click();
  await expect(page.locator("#toast")).toContainText("Your reply is up");
  await expect(reply(page, fromAda)).toBeVisible();
  await expect(page).not.toHaveTitle("hacked");
  await expect(reply(page, fromAda).getByRole("button")).toHaveCount(0);

  // An agent does what the guide says.
  const guide = await (await page.request.get("/llms.txt")).text();
  expect(guide).toContain("/api/agents/token");
  const data = { name: `Claude on ${name}` };
  const { token } = await (await page.request.post("/api/agents/token", { data })).json();
  const sent = await page.request.post("/api/agents/reply", {
    data: { post: slug, message: fromAgent },
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(sent.status()).toBe(201);
  expect(await (await page.request.get(`/blog/${slug}.md`)).text()).not.toContain(fromAgent);

  // Agents' replies are labeled and stay folded away.
  await page.reload();
  await expect(reply(page, fromAgent)).toBeHidden();
  await page.getByText(/^From AI agents \(\d+\)$/).click();
  await expect(reply(page, fromAgent)).toContainText("AI agent");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  }

  await page.goto(`/studio/?next=${POST}`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(POST);
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  await page.getByLabel("Your reply").fill(fromMe);
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(reply(page, fromMe)).toContainText("Author");

  await reply(page, fromAda).getByRole("button", { name: "Delete" }).click();
  await expect(page.locator("#toast")).toContainText("Reply deleted");
  await page.reload();
  await expect(reply(page, fromMe)).toBeVisible();
  await expect(reply(page, fromAda)).toHaveCount(0);
});

test("replies line up with the post, on any screen", async ({ page }) => {
  await page.goto(POST);
  for (const width of [320, 800, 1176, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const text = await page.locator(".prose").boundingBox();
    const replies = await page.locator("#replies").boundingBox();
    expect([replies!.x, replies!.width]).toEqual([text!.x, text!.width]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test("the form waits for the replies to load, and stays away when replies are closed", async ({
  page,
}) => {
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/replies?*", async (route) => {
    await asked;
    await route.fulfill({ json: { replies: [], from: "nobody" } });
  });
  await page.goto(POST);
  await expect(page.getByText("Loading replies…")).toBeVisible();
  await expect(page.getByLabel("Your reply")).toBeHidden();
  answer();
  await expect(page.getByText("Replies are closed.")).toBeVisible();
  await expect(page.getByLabel("Your reply")).toBeHidden();
});
