import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { caughtEmails, forgetLimits, signIn } from "./fixtures.ts";
import { POST } from "../helpers/posts.ts";

test.beforeEach(forgetLimits);

test("someone leaves an address with a note, and only I can see it", async ({ page }, {
  project,
}) => {
  test.slow(); // the local server prepares each page the first time it's opened
  const email = `ada-${project.name}@example.org`;
  const text = `Write to me, from ${project.name}`;

  await page.goto("/guestbook/");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your email (optional)").fill(email);
  await page.getByLabel("Your note").fill(text);
  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  const note = page.getByRole("listitem").filter({ hasText: text });
  await expect(note).toBeVisible();
  await expect(page.getByText(email)).toHaveCount(0);
  expect(await (await page.request.get("/api/guestbook")).text()).not.toContain(email);
  expect(caughtEmails().at(-1)).toMatchObject({ reply_to: email });

  await signIn(page, "/studio/contacts/");
  const contact = page.getByRole("listitem").filter({ hasText: email });
  await expect(contact).toContainText(text);
  const link = contact.getByRole("link", { name: email });
  await expect(link).toHaveAttribute("href", `mailto:${email}`);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.setViewportSize(size);

  page.on("dialog", (dialog) => dialog.accept());
  await contact.getByRole("button", { name: "Forget" }).click();
  await expect(contact).toHaveCount(0);
  await page.goto("/guestbook/");
  await expect(note).toBeVisible(); // what they wrote stays
});

test("a reply says when its agent was verified, and only then", async ({ page }) => {
  const reply = { kind: "agent", message: "Hi", createdAt: "2026-12-22T00:00:00Z" };
  const replies = [
    { ...reply, id: "1", name: "Goose", verifiedAs: "ChatGPT" },
    { ...reply, id: "2", name: "Heron" },
  ];
  await page.route("/api/replies?*", (route) =>
    route.fulfill({ json: { replies, from: "everyone" } }),
  );
  await page.goto(`/blog/${POST}/`);
  await page.getByText("From AI agents (2)").click();
  const row = (name: string) => page.getByRole("listitem").filter({ hasText: `${name}, ` });
  await expect(row("Goose")).toContainText("AI agent, verified as ChatGPT");
  await expect(row("Heron")).not.toContainText("verified");
});
