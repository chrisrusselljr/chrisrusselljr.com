/** The small touches in src/styles/motion.css, and that they stay out of the way. */
import { expect, type Page, test } from "@playwright/test";
import { FILE_POSTS } from "../../src/file-posts.ts";
import { curlQuotes } from "../../src/lib/text.ts";
import { POST } from "../helpers/posts.ts";
import { forgetLimits } from "./fixtures.ts";

const TITLE = curlQuotes(FILE_POSTS[POST]);

test.beforeEach(forgetLimits);

/** What moved when a page changed. It's read on the new page, because that's where it happens. */
async function moved(page: Page, follow: () => Promise<unknown>) {
  await page.addInitScript(() => {
    addEventListener("pagereveal", async (event) => {
      const { viewTransition } = event as PageRevealEvent;
      await viewTransition?.ready;
      const parts = document.getAnimations().map(({ effect }) => {
        return (effect as KeyframeEffect).pseudoElement ?? "";
      });
      document.documentElement.dataset.moved = viewTransition ? parts.join(" ") : "nothing";
    });
  });
  await page.goto("/blog/");
  await follow();
  await page.waitForFunction(() => location.pathname !== "/blog/");
  const root = page.locator("html[data-moved]");
  return root.getAttribute("data-moved");
}

const openPost = (page: Page) => () => page.getByRole("link", { name: TITLE }).click();

test("the title that's followed travels to its post, and nothing else does", async ({ page }) => {
  const parts = await moved(page, openPost(page));
  expect(parts).toContain("group(title)");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
});

test("the menu's dot travels to the next page", async ({ page }) => {
  const parts = await moved(page, () =>
    page.getByRole("link", { name: "Projects", exact: true }).click(),
  );
  expect(parts).toContain("group(here)");
  expect(parts).not.toContain("group(title)");
});

test("nothing moves for people who ask for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await moved(page, openPost(page))).toBe("nothing");

  await page.getByRole("button", { name: "Switch between light and dark" }).click();
  await expect(page.locator("html")).not.toHaveClass(/recoloring/);
  await page.goto("/");
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("a new note is marked, and its thanks use the visitor's name", async ({ page }) => {
  await page.goto("/guestbook/");
  await page.getByLabel("Your name").fill("Sam Ortiz Jr.");
  await page.getByLabel("Your note").fill("Nice timeline.");
  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  await expect(page.locator("#toast span")).toHaveText(
    "Your note is up. Thanks for stopping by, Sam Ortiz Jr.",
  );
  await expect(page.locator(".just-posted")).toContainText("Nice timeline.");
  await page.reload();
  await expect(page.getByText("Nice timeline.").first()).toBeVisible();
  await expect(page.locator(".just-posted")).toHaveCount(0);
});

test("a pop-up only shows a tick when things went well", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const email = page.getByRole("link", { name: "Email" });
  await email.click();
  await expect(page.locator("#toast svg")).toBeVisible();
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("blocked"));
  });
  await email.click();
  await expect(page.locator("#toast")).toContainText("@");
  await expect(page.locator("#toast svg")).toBeHidden();
});

test("a paper plane takes off when something is sent, unless motion is off", async ({ page }) => {
  const send = async () => {
    await page.goto("/message/");
    await page.getByLabel("Your name").fill("Sam Ortiz");
    await page.getByLabel("Your email").fill("sam@example.com");
    await page.getByLabel("Your message").fill("Hello from the paper plane test.");
    const button = page.getByRole("button", { name: "Send", exact: true });
    await button.click();
    await expect(page.locator("#toast")).toContainText("Message sent");
    return button.locator("> span");
  };
  const plane = await send();
  await expect(plane).toBeVisible();
  await expect(plane).toBeHidden(); // it has flown away

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(await send()).toBeHidden();
});
