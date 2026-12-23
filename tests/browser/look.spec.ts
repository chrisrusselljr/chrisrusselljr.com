import { expect, type Page, test } from "@playwright/test";
import { NAME, SITE } from "../../src/config.ts";
import { PROJECTS } from "../../src/projects.ts";
import { FIRST_POST } from "../helpers/posts.ts";

const POST = `/blog/${FIRST_POST}/`;
const PROJECT = `/projects/${PROJECTS[0].slug}/`;

const background = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const LIGHT = "rgb(251, 251, 250)";
const DARK = "rgb(34, 37, 42)";

test("light or dark follows the device until someone chooses", async ({ page }) => {
  const themeSwitch = page.getByRole("button", { name: "Switch between light and dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  expect(await background(page)).toBe(LIGHT);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => background(page)).toBe(DARK);

  await themeSwitch.click();
  await expect.poll(() => background(page)).toBe(LIGHT);
  await page.goto(POST);
  expect(await background(page)).toBe(LIGHT);

  // Switching back to what the device uses goes back to following it.
  await themeSwitch.click();
  await expect.poll(() => background(page)).toBe(DARK);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => background(page)).toBe(LIGHT);
});

test("a post can be shared, and has its own preview picture", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(POST);
  const address = `${SITE}${POST}`;

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.locator("#toast")).toContainText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);

  const linkedIn = await page.getByRole("link", { name: "Share on LinkedIn" }).getAttribute("href");
  expect(new URL(linkedIn!).searchParams.get("url")).toBe(`${address}?utm_source=linkedin`);

  const picture = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(picture).toBe(`${address}card.png`);
  const response = await page.request.get(new URL(picture!).pathname);
  const png = await response.body();
  expect(response.headers()["content-type"]).toBe("image/png");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);

  expect((await page.request.get("/blog/no-such-post/card.png")).status()).toBe(404);
});

test("every page tells search engines and link previews what it is", async ({ page }) => {
  const content = (selector: string) => page.locator(selector).getAttribute("content");
  for (const path of ["/", "/blog/", "/guestbook/", "/message/", "/agents/", PROJECT, POST]) {
    await page.goto(path);
    const canonical = await page.locator("link[rel=canonical]").getAttribute("href");
    expect(canonical).toBe(`${SITE}${path}`);
    expect(await content('meta[property="og:url"]')).toBe(canonical);
    expect((await content("meta[name=description]"))?.length).toBeGreaterThan(10);

    const picture = await content('meta[property="og:image"]');
    expect((await page.request.get(new URL(picture!).pathname)).ok(), picture!).toBe(true);
    for (const data of await page.locator('script[type="application/ld+json"]').allTextContents()) {
      JSON.parse(data);
    }
  }

  for (const icon of await page.locator("link[rel*=icon], link[rel=manifest]").all()) {
    const href = await icon.getAttribute("href");
    expect((await page.request.get(href!)).ok(), href!).toBe(true);
  }
});

test("a post ends with who wrote it and what to read next", async ({ page }) => {
  await page.goto(POST);
  const next = page.getByRole("region", { name: "Read next" });
  await expect(next.getByRole("link", { name: NAME })).toHaveAttribute("href", "/");
  await expect(next.getByRole("listitem")).toHaveCount(2);
  await next.getByRole("listitem").getByRole("link").first().click();
  await expect(page).not.toHaveURL(POST);
  await expect(page.getByRole("region", { name: "Read next" })).toBeVisible();
});
