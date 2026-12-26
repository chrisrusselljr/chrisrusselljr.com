/** The part of the visitor count that runs in the reader's browser. */
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import type { PostSummary, Summary } from "../../netlify/lib/stats/report.ts";
import { NEW_HERE, signIn, SLOW } from "./fixtures.ts";

const PARAGRAPH = "Buyers compare quotes and write down why they chose one. ".repeat(8);

test.use(NEW_HERE);

let me: APIRequestContext;

test.beforeEach(async ({ playwright, browser, baseURL }) => {
  // In a browser of its own, because my visits aren't counted.
  const page = await browser.newPage({ baseURL });
  await signIn(page);
  const storageState = await page.context().storageState();
  await page.context().close();
  const extraHTTPHeaders = { origin: baseURL! };
  me = await playwright.request.newContext({ baseURL, extraHTTPHeaders, storageState });
});

test.afterEach(() => me.dispose());

const stats = async (query = ""): Promise<Summary> =>
  (await me.get(`/api/studio/stats?days=1${query}`)).json();
const viewsOf = async (path: string) =>
  (await stats()).pages.find((page) => page.path === path)?.views ?? 0;

/** Publishes a post that's many screens long, and returns its address. */
async function publishLongPost(slug: string) {
  const { post, version } = await (await me.post("/api/studio/posts")).json();
  const body = Array(30).fill(PARAGRAPH).join("\n\n");
  const changes = { title: "A long post", slug, description: "For the visitor count.", body };
  const saved = await me.put(`/api/studio/posts/${post.id}`, { data: { version, changes } });
  const data = { version: (await saved.json()).version };
  const published = await me.post(`/api/studio/posts/${post.id}/publish`, { data });
  expect(published.ok()).toBe(true);
  return `/blog/${slug}/`;
}

/** Scrolls to the middle of a tenth of the post and stays there, without really waiting. */
async function readPart(page: Page, part: number, seconds: number) {
  await page.evaluate(
    (progress) => {
      const { bottom } = document.querySelector("[data-reading]")!.getBoundingClientRect();
      // The counter has to notice the scroll before the clock jumps ahead.
      const noticed = new Promise<void>((resolve) =>
        addEventListener("scroll", () => resolve(), { once: true }),
      );
      scrollTo({ top: (scrollY + bottom - innerHeight) * progress, behavior: "instant" });
      return noticed;
    },
    part / 10 - 0.05,
  );
  await page.clock.runFor(seconds * 1000);
}

test("reading a post counts where the time went, what was clicked and where I came from", async ({
  page,
  context,
}, { project }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  const path = await publishLongPost(`long-post-${project.name}`);

  // From here, time only passes when told to.
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await page.goto(`${path}?utm_source=test-${project.name}`);
  for (const part of [1, 2, 3, 4, 5]) await readPart(page, part, part === 4 ? 40 : 10);
  await page.clock.runFor(5 * 60_000); // walks away, so most of this shouldn't count
  await page.getByRole("link", { name: "Writing" }).click();
  await expect(page).toHaveURL("/blog/");

  await expect.poll(() => viewsOf(path)).toBe(1);
  const post = (await (
    await me.get(`/api/studio/stats?days=1&path=${path}`)
  ).json()) as PostSummary;
  const seconds = post.parts.map((part) => part.averageSeconds);
  expect(seconds.slice(1, 4)).toEqual([10, 10, 40]);
  expect(seconds[4]).toBeGreaterThanOrEqual(59); // it stops a minute after the last scroll
  expect(seconds[4]).toBeLessThanOrEqual(61);
  expect(seconds.slice(5)).toEqual([0, 0, 0, 0, 0]);
  expect(post.parts[9].reachedPercent).toBe(0);
  expect(post.sources).toEqual([{ name: `test-${project.name}`, count: 1 }]);
  expect(post.clicks).toEqual([{ name: "/blog/", count: 1 }]);

  // Nobody asked for a cookie, and the privacy page promises that there isn't one.
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({});
});

test("the switch on the privacy page stops the count", async ({ page }) => {
  test.slow(); // the local server is slow to answer, and this opens seven pages
  await page.goto("/privacy/");
  await page.getByRole("button", { name: "Don’t count me" }).click();
  await expect(page.getByRole("button", { name: "Count me again" })).toBeVisible();

  const before = await viewsOf("/message/");
  await page.goto("/message/");
  await page.goto("/privacy/");
  await page.getByRole("button", { name: "Count me again" }).click();
  await page.goto("/message/");
  await page.goto("/privacy/");
  // The second visit arriving proves that the first would have by now.
  await expect.poll(() => viewsOf("/message/"), SLOW).toBe(before + 1);
});

test("the numbers from last time show at once, and go when I sign out", async ({ page }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  await signIn(page, "/studio/stats/");
  const status = page.locator("#status");
  await expect(page.locator("#progress")).toBeVisible(SLOW);
  await expect(status).toBeEmpty();

  // The newest numbers never arrive, so whatever shows is from last time.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/studio/stats?*", async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await expect(page.locator("#progress")).toBeVisible();
  await expect(status).toHaveText("Getting the newest numbers…");
  // The list of readers doesn't wait for them.
  await expect(page.locator("#readers")).not.toHaveText("Loading…", SLOW);
  // A time that wasn't kept can't show anything yet.
  await page.getByLabel("Show").selectOption("7");
  await expect(status).toHaveText("Loading…");
  answer();
  await expect(status).toBeEmpty(SLOW);

  const kept = () => page.evaluate(() => localStorage.getItem("last-numbers"));
  expect(JSON.parse((await kept())!).days).toBe("7");
  await page.goto("/studio/account/");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL("/studio/"); // nothing can be read while it's on its way
  await expect.poll(kept).toBeNull();
});
