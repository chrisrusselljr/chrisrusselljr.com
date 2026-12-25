import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { EMAIL, NAME } from "../../src/config.ts";
import { PROJECTS } from "../../src/projects.ts";
import { caughtEmails, signIn } from "./fixtures.ts";
import { POST } from "../helpers/posts.ts";

const PAGES = [
  "/",
  "/guestbook/",
  "/message/",
  "/resume/",
  "/privacy/",
  "/agents/",
  "/nowhere/",
  "/blog/",
  `/blog/${POST}/`,
  "/projects/",
  `/projects/${PROJECTS[0].slug}/`,
];

const toast = (page: Page) => page.locator("#toast");

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

for (const path of PAGES) {
  test(`${path} is accessible in light and dark, and fits a small phone`, async ({ page }) => {
    await page.goto(path);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      // The local server can cover the page with an error of its own, which visitors never see.
      const scan = new AxeBuilder({ page }).exclude("vite-error-overlay");
      const { violations } = await scan.analyze();
      expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
    }

    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
}

test("pages made on request have the site's security headers", async ({ request }) => {
  for (const path of ["/", "/blog/", "/nothing-here/", "/blog/nothing-here/"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["x-frame-options"], path).toBe("SAMEORIGIN");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
  }
});

test("the resume page shows every job and degree in the file AI agents read", async ({
  page,
  request,
}) => {
  const resume = await (await request.get("/resume.json")).json();
  await page.goto("/resume/");
  const roles = await page.locator("article h3").allTextContents();
  const expected = resume.work.map((job: { position: string }) => job.position);
  expect(roles.slice(0, expected.length)).toEqual(expected);
  for (const { institution, startDate, endDate } of resume.education) {
    await expect(page.getByText(`${institution}, ${startDate} to ${endDate}`)).toBeVisible();
  }
});

test("a saved copy of the resume says whose it is, even from a dark screen", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/resume/");
  await expect(page.getByRole("button", { name: "Save as PDF" })).toBeVisible();

  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  const top = page.locator("main header");
  await expect(top).toContainText(NAME);
  await expect(top).toContainText(EMAIL);
  await expect(page.getByRole("button", { name: "Save as PDF" })).toBeHidden();
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test("links to other sites open in a new tab, and links within this one don't", async ({
  page,
}) => {
  await page.goto("/");
  for (const link of await page.locator("a:visible").all()) {
    const href = await link.getAttribute("href");
    if (href?.startsWith("mailto:")) continue;
    const target = href?.startsWith("http") ? "_blank" : null;
    expect(await link.getAttribute("target"), href ?? "").toBe(target);
  }
});

test("Email copies my address and offers the message form", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  // It's in the menu, or in the footer on phones.
  await page.getByRole("link", { name: "Email", exact: true }).click();

  await expect(toast(page)).toContainText("Email copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(EMAIL);

  await toast(page).getByRole("link").click();
  await expect(page).toHaveURL("/message/");
});

test("a visitor signs the guestbook, and I delete the note", async ({ page }, { project }) => {
  // HTML in a note has to show as text, and never run.
  const text = `Hello from ${project.name} <img src=x onerror="document.title='hacked'">`;
  const note = page.getByRole("listitem").filter({ hasText: text });

  await page.goto("/guestbook/");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your note").fill(text);
  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  await expect(toast(page)).toContainText("Your note is up");
  await expect(note).toBeVisible();
  await expect(page).toHaveTitle(/^Guestbook/);
  await expect(note.getByRole("button")).toHaveCount(0);
  expect(caughtEmails().at(-1)).toMatchObject({ to: EMAIL, text: `${text}\n\nAda` });

  await page.goto("/guestbook/manage/"); // the address it used to have
  await expect(page).toHaveURL("/studio/?next=/guestbook/");
  await signIn(page, "/guestbook/");
  await note.getByRole("button", { name: "Delete" }).click();
  await expect(toast(page)).toContainText("Note deleted");
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(note).toHaveCount(0);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();
});

test("a note with a link is turned away, and keeps what was typed", async ({ page }) => {
  await page.goto("/guestbook/");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your note").fill("Buy now at spam.com");
  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  await expect(page.getByText("Links and email addresses aren’t allowed")).toBeVisible();
  await expect(page.getByLabel("Your note")).toHaveValue("Buy now at spam.com");
});

test("a message reaches my inbox, and I can reply to it", async ({ page }) => {
  await page.goto("/message/");
  await page.getByLabel("Your name").fill("Grace");
  await page.getByLabel("Your email").fill("grace@example.com");
  await page.getByLabel("Your message").fill("Can we talk?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(toast(page)).toContainText("Message sent");
  await expect(page.getByLabel("Your message")).toHaveValue("");
  expect(caughtEmails().at(-1)).toMatchObject({
    to: EMAIL,
    subject: "[Preview] Message from Grace",
    reply_to: "grace@example.com",
  });
});

test("the footer has my way in, and the guide for AI agents", async ({ page, request }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  await footer.getByRole("link", { name: "For AI agents" }).click();
  await expect(page.getByRole("heading", { name: "What you can do here" })).toBeVisible();
  const guide = await page.getByRole("link", { name: "plain text" }).getAttribute("href");
  expect(await (await request.get(guide!)).text()).toContain("/agents/mcp");

  await footer.getByRole("link", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();

  for (const guess of ["/login", "/admin"]) {
    await page.goto(guess);
    await expect(page).toHaveURL("/studio/");
  }
});
