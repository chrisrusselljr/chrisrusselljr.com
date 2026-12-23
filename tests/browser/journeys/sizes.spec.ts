/** The public pages on every size of screen, from a small phone to a large monitor. */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { X } from "../../../src/config.ts";
import { PROJECTS } from "../../../src/projects.ts";
import { FIRST_POST } from "../../helpers/posts.ts";

const POST = `/blog/${FIRST_POST}/`;
const PROJECT = `/projects/${PROJECTS[0].slug}/`;
const PAGES = ["/", "/blog/", POST, "/projects/", PROJECT, "/guestbook/", "/message/", "/resume/"];
const SIZES = [
  { width: 320, height: 568 },
  { width: 375, height: 812 },
  { width: 402, height: 874 },
  { width: 430, height: 932 },
  { width: 679, height: 900 },
  { width: 680, height: 900 },
  { width: 844, height: 390 }, // a phone on its side
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
];

/** How many lines the links and buttons inside take up. */
async function lines(row: Locator) {
  const tops = await row.locator("a:visible, button:visible").evaluateAll((items) =>
    items.map((item) => {
      const { top, height } = item.getBoundingClientRect();
      return Math.round((top + height / 2) / 10);
    }),
  );
  return new Set(tops).size;
}

/** How far each row's text is, at its worse end, from where the line above the footer ends. */
const footerEdges = (footer: Locator) =>
  footer.evaluate((element) => {
    const line = element.getBoundingClientRect();
    return [...element.querySelectorAll("div")]
      .filter((row) => row.checkVisibility())
      .map((row) => {
        const text = document.createRange();
        text.selectNodeContents(row.firstElementChild!);
        const { left } = text.getBoundingClientRect();
        text.selectNodeContents(row.lastElementChild!);
        const { right } = text.getBoundingClientRect();
        return Math.round(Math.max(Math.abs(left - line.left), Math.abs(line.right - right)));
      });
  });

const signInHere = (page: Page) => page.addInitScript(() => localStorage.setItem("role", "owner"));

for (const isSignedIn of [false, true]) {
  const who = isSignedIn ? "me" : "a visitor";
  test(`the menu and footer stay tidy at every size, for ${who}`, async ({ page }) => {
    if (isSignedIn) await signInHere(page);
    await page.goto("/");
    const menu = page.getByRole("navigation", { name: "Main" });
    const footer = page.getByRole("contentinfo");

    for (const size of SIZES) {
      await page.setViewportSize(size);
      const width = `at ${size.width}px`;
      expect(await lines(menu), width).toBe(1);
      // Someone signed in with Google has their picture there too.
      const setSignedIn = (signedIn: boolean) =>
        page.locator("#visitor").evaluate((button, hidden) => {
          (button as HTMLButtonElement).hidden = hidden;
        }, !signedIn);
      await setSignedIn(true);
      expect(await lines(menu), `${width}, signed in`).toBe(1);
      await setSignedIn(false);
      for (const row of await footer.locator("div:visible").all()) {
        expect(await lines(row), width).toBe(1);
      }
      for (const gap of await footerEdges(footer)) {
        expect(gap, `the footer's edges ${width}`).toBe(0);
      }
      // Each of these is in the menu or the footer, and never in both.
      for (const name of ["Guestbook", "LinkedIn", ...(X ? ["X"] : []), "GitHub", "Email"]) {
        const links = menu.or(footer).getByRole("link", { name, exact: true });
        await expect(links, `${name} ${width}`).toHaveCount(1);
      }
      const wayIn = footer.getByRole("link", { name: isSignedIn ? "Studio" : "Sign in" });
      await expect(wayIn).toHaveAttribute("href", "/studio/");
    }
  });
}

test("no page scrolls sideways, and the footer is never left floating", async ({ page }) => {
  for (const path of [...PAGES, "/no-such-page/"]) {
    await page.goto(path);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const { spare, below } = await page.evaluate(() => ({
        spare: document.documentElement.clientWidth - document.documentElement.scrollWidth,
        below:
          innerHeight - document.querySelector("body > footer")!.getBoundingClientRect().bottom,
      }));
      expect(spare, `${path} at ${size.width}px`).toBe(0);
      expect(below, `${path} at ${size.width}px`).toBeLessThanOrEqual(40);
    }
  }
});

test("a phone's own share menu takes the place of X and email", async ({ page }, { project }) => {
  test.skip(project.name !== "phone");
  await page.addInitScript(() => (navigator.share = async () => {}));
  await page.setViewportSize(SIZES[0]!);
  await page.goto(POST);
  const share = page.getByRole("group", { name: "Share this post" });
  await expect(share.getByRole("button", { name: "More ways to share" })).toBeVisible();
  await expect(share.getByRole("link", { name: "Share on LinkedIn" })).toBeVisible();
  await expect(share.getByRole("link", { name: "Share on X" })).toBeHidden();
  await expect(share.getByRole("link", { name: "Share by email" })).toBeHidden();
  expect(await lines(share)).toBe(1);
});
