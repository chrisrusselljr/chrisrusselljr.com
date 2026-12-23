/** Anyone with something to say: a person who wants to work with me, a guest, or a reader with a reply. */
import { expect, type Page, test } from "@playwright/test";
import { JOB, LINKEDIN } from "../../../src/config.ts";
import { caughtEmails, forgetLimits } from "../fixtures.ts";
import { POST } from "../../helpers/posts.ts";

const toast = (page: Page) => page.locator("#toast");

test.beforeEach(forgetLimits);

test("someone who wants to work with me reads the resume, and gets in touch", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(JOB.title).first()).toBeInViewport({ ratio: 1 });
  const linkedIn = page.getByRole("link", { name: "LinkedIn" }).first();
  await expect(linkedIn).toHaveAttribute("href", LINKEDIN);

  await expect(page.getByRole("link", { name: "Send me a message" })).toBeInViewport({ ratio: 1 });

  await page.getByRole("link", { name: "Resume" }).click();
  await expect(page.getByText(/ to now$/)).toBeInViewport(); // the current job comes first
  await page.getByRole("link", { name: "Send me a message" }).click();
  await page.getByLabel("Your name").fill("Grace");
  await page.getByLabel("Your email").fill("grace@example"); // a slip that browsers let through
  await page.getByLabel("Your message").fill("Could we talk about a project?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Please check your email address")).toBeVisible();
  await expect(page.getByLabel("Your message")).toHaveValue("Could we talk about a project?");

  await page.getByLabel("Your email").fill("grace@example.com");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(toast(page)).toContainText("Message sent");
  await expect(page.getByText("Please check your email address")).toBeHidden();
  expect(caughtEmails().at(-1)?.text).toContain("Could we talk about a project?");
});

test("a guest rewords a note that was turned away", async ({ page }, { project }) => {
  const text = `What a fine site, seen on ${project.name}`;
  await page.goto("/guestbook/");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your note").fill(`${text}, no sh1t`);
  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  await expect(page.getByText("Let’s keep it friendly.")).toBeVisible();

  await page.getByLabel("Your note").fill(text);
  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  await expect(toast(page)).toContainText("Your note is up");
  await expect(page.getByRole("listitem").filter({ hasText: text })).toHaveCount(1);
});

test("on a slow connection, a reply shows it's on its way and is only sent once", async ({ page }, {
  project,
}) => {
  let sent = 0;
  let connect = () => {};
  const connected = new Promise<void>((resolve) => (connect = resolve));
  await page.route("**/api/reply", async (route) => {
    sent += 1;
    await connected;
    await route.continue();
  });

  const text = `I saw this on ${project.name}`;
  await page.goto(`/blog/${POST}/`);
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your reply").fill(text);
  const button = page.getByRole("button", { name: "Reply", exact: true });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Sending…")).toBeVisible();
  await page.keyboard.press("Enter"); // did that work? try again
  connect();

  await expect(page.getByRole("listitem").filter({ hasText: text })).toHaveCount(1);
  await expect(page.getByText("Sending…")).toBeHidden();
  await expect(button).toBeFocused();
  expect(sent).toBe(1);
});

test("a message isn't lost when the connection drops", async ({ page, context }) => {
  await page.goto("/message/");
  await page.getByLabel("Your name").fill("Grace");
  await page.getByLabel("Your email").fill("grace@example.com");
  await page.getByLabel("Your message").fill("Sent from a train");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Please check your connection and try again.")).toBeVisible();

  await context.setOffline(false);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(toast(page)).toContainText("Message sent");
  expect(caughtEmails().at(-1)?.text).toContain("Sent from a train");
});

test("someone who reaches a limit is told what to do", async ({ page }) => {
  await page.goto("/guestbook/");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your note").fill("One more");
  const limits = [
    // Netlify's own answer has no reason in it. The site's does.
    { answer: { status: 429, body: "Too Many Requests" }, says: "Please wait a few minutes" },
    {
      answer: { status: 429, json: { error: "Come back tomorrow." } },
      says: "Come back tomorrow.",
    },
  ];
  for (const { answer, says } of limits) {
    await page.route("**/api/guestbook/sign", (route) => route.fulfill(answer), { times: 1 });
    await page.getByRole("button", { name: "Sign the guestbook" }).click();
    await expect(page.getByText(says)).toBeVisible();
    await expect(page.getByLabel("Your note")).toHaveValue("One more");
  }
});

test("a message sent before the page is ready isn't lost or put in the address", async ({
  page,
}) => {
  let load = () => {};
  const loaded = new Promise<void>((resolve) => (load = resolve));
  await page.route(/message\.astro\?|\/_astro\/message/, async (route) => {
    await loaded;
    await route.continue();
  });
  await page.goto("/message/", { waitUntil: "commit" });
  await page.getByLabel("Your message").fill("Typed quickly");
  await page.getByLabel("Your name").fill("Grace");
  await page.getByLabel("Your name").press("Enter");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  load();
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await expect(page.getByLabel("Your message")).toHaveValue("Typed quickly");
  await expect(page).toHaveURL("/message/");
});
