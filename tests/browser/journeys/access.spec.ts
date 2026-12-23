/** Getting around without a mouse, or without seeing the page. */
import { expect, type Page, test } from "@playwright/test";
import { PROJECTS } from "../../../src/projects.ts";
import { forgetLimits } from "../fixtures.ts";
import { POST } from "../../helpers/posts.ts";

const PAGES = [
  "/",
  "/resume/",
  "/blog/",
  `/blog/${POST}/`,
  "/projects/",
  `/projects/${PROJECTS[0].slug}/`,
  "/guestbook/",
  "/message/",
  "/privacy/",
  "/agents/",
];

test.beforeEach(forgetLimits);

/** Safari only tabs to links when Option is held, unless a setting is changed. */
const tab = (page: Page, browserName: string) =>
  page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");

test("the menu can be skipped, and a note signed, with only a keyboard", async ({
  page,
  browserName,
}, { project }) => {
  await page.goto("/guestbook/");
  await tab(page, browserName);
  const skip = page.getByRole("link", { name: "Skip the menu" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Enter");

  const text = `Signed without a mouse on ${project.name}`;
  await tab(page, browserName);
  await expect(page.getByRole("link", { name: "Continue with Google" })).toBeFocused();
  await tab(page, browserName);
  await expect(page.getByRole("link", { name: "What I keep" })).toBeFocused();
  await tab(page, browserName);
  await expect(page.getByLabel("Your name")).toBeFocused();
  await page.keyboard.type("Ada");
  await tab(page, browserName);
  await expect(page.getByLabel("Your email (optional)")).toBeFocused();
  await tab(page, browserName);
  await page.keyboard.type(text);
  await tab(page, browserName);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listitem").filter({ hasText: text })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign the guestbook" })).toBeFocused();
});

test("a screen reader finds its way around every page", async ({ page }) => {
  for (const path of PAGES) {
    await page.goto(path);
    for (const landmark of ["navigation", "main", "contentinfo"] as const) {
      await expect(page.getByRole(landmark), `${landmark} on ${path}`).toHaveCount(1);
    }
    // One title, and no level left out below it.
    const headings = page.getByRole("heading");
    const levels = await headings.evaluateAll((all) => all.map(({ tagName }) => +tagName[1]));
    expect(
      levels.filter((level) => level === 1),
      path,
    ).toHaveLength(1);
    levels.forEach((level, index) => {
      expect(level, path).toBeLessThanOrEqual((levels[index - 1] ?? 0) + 1);
    });
  }
});

test("a screen reader says what happened to a message", async ({ page }) => {
  await page.goto("/message/");
  // Only a status that was there from the start gets read out when its text changes.
  const inForm = page.locator("form").getByRole("status");
  const popUp = page.locator("#toast[role=status]");
  await expect(inForm).toHaveCount(1);
  await expect(popUp).toHaveCount(1);

  await page.getByLabel("Your name").fill("Grace");
  await page.getByLabel("Your email").fill("grace@example");
  await page.getByLabel("Your message").fill("Hello");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(inForm).toHaveText(/check your email address/);
  await page.getByLabel("Your email").fill("grace@example.com");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(popUp).toContainText("Message sent");
});
