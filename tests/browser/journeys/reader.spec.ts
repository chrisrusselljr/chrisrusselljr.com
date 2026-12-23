/** Someone who came to read: from a shared link, from the home page, or by following along. */
import { expect, test } from "@playwright/test";
import { NAME } from "../../../src/config.ts";
import { FILE_POSTS } from "../../../src/file-posts.ts";
import { curlQuotes } from "../../../src/lib/text.ts";
import { FIRST_POST, LONG_POST } from "../../helpers/posts.ts";

const POST = `/blog/${LONG_POST}/`;

test("a shared link opens on the post, and leads on to the rest of the site", async ({ page }) => {
  await page.goto(`${POST}?utm_source=linkedin`, { referer: "https://www.linkedin.com/" });

  // Before scrolling: what this is, who wrote it, how long it takes, and the first words.
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
  const article = page.getByRole("article");
  await expect(article.getByRole("link", { name: NAME })).toBeInViewport();
  await expect(article.getByText(/^\d+ min read$/)).toBeInViewport();
  await expect(article.locator(".prose > :first-child")).toBeInViewport();

  // Curious about the author, then back to where they were.
  await article.getByRole("link", { name: NAME }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(NAME);
  await page.goBack();
  await expect(page).toHaveURL(`${POST}?utm_source=linkedin`);

  // The end of the post leads to another one.
  const next = page.getByRole("region", { name: "Read next" });
  await next.getByRole("link", { name: "All posts" }).scrollIntoViewIfNeeded();
  const link = next.getByRole("listitem").getByRole("link").first();
  const title = await link.textContent();
  await link.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title!);
});

test("the home page leads to a post in one step", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("main")
    .getByRole("link", { name: curlQuotes(FILE_POSTS[FIRST_POST]) })
    .click();
  await expect(page).toHaveURL(`/blog/${FIRST_POST}/`);
  await expect(page.getByRole("article")).toBeVisible();
});

test("the feed has every post, and its links work", async ({ page, baseURL }) => {
  await page.goto("/blog/");
  const posts = page.getByRole("main").getByRole("listitem");
  const listed = await posts.getByRole("heading", { level: 2 }).count();
  const feed = await page.getByRole("link", { name: "RSS" }).getAttribute("href");
  const xml = await (await page.request.get(feed!)).text();
  const links = [...xml.matchAll(/<item>.*?<link>(.*?)<\/link>/gs)].map(([, link]) => link);
  expect(links).toHaveLength(listed);
  for (const link of links) {
    // The feed names the live site, so ask this copy for the same page instead.
    const { pathname } = new URL(link);
    expect((await page.request.get(new URL(pathname, baseURL).href)).ok(), link).toBe(true);
  }
});

test("a broken link says so, and offers a way out", async ({ page }) => {
  expect((await page.goto("/blog/a-post-that-moved/"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("That page isn’t here");
  await page.getByRole("link", { name: "my writing" }).click();
  await expect(page).toHaveURL("/blog/");
});

test("everything still works for someone who blocks storage", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await page.goto(POST);
  await expect(page.getByLabel("Your reply")).toBeVisible();
  await page.goto("/guestbook/");
  await expect(page.getByText("Loading notes…")).toBeHidden();
  expect(errors).toEqual([]);
});
