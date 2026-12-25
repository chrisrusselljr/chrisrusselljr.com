/** What makes pages open sooner: asking for data early, and fetching a page just before it's opened. */
import { expect, test } from "@playwright/test";
import { signIn, SLOW } from "./fixtures.ts";

const PAGES = {
  "/studio/": ["account", "posts", "connections"],
  "/studio/account/": ["account", "connections"],
  "/studio/contacts/": ["contacts"],
  "/studio/launches/": ["launches"],
  "/studio/people/": ["people"],
  "/studio/replies/": ["replies", "comments"],
  "/studio/stats/": ["stats?days=30", "readers"],
};

test("each studio page asks for its data once, however early it asks", async ({ page }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  await signIn(page);
  let asked: string[] = [];
  page.on("request", (request) => {
    const [, path] = request.url().split("/api/studio/");
    if (path) asked.push(path);
  });
  for (const [path, expected] of Object.entries(PAGES)) {
    await page.goto("/privacy/"); // so that nothing from the last page is still being asked for
    asked = [];
    await page.goto(path);
    await expect(page.locator("#status")).toBeEmpty(SLOW);
    await page.waitForLoadState("networkidle");
    expect(asked.sort(), path).toEqual(expected.sort());
  }
});

test("the editor asks for its post once, before its own code has arrived", async ({ page }) => {
  test.slow();
  await signIn(page);
  await page.getByRole("button", { name: "New post" }).click();
  await expect(page.locator("#panes")).toBeVisible(SLOW);
  const post = `posts/${new URL(page.url()).searchParams.get("id")}`;

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/tiptap/, async (route) => {
    await held;
    await route.continue();
  });
  const asked: string[] = [];
  page.on("request", (request) => {
    const [, path] = request.url().split("/api/studio/");
    if (path) asked.push(path);
  });
  await page.reload({ waitUntil: "commit" });
  await expect.poll(() => asked.toSorted(), SLOW).toEqual(["account", post]);
  release();
  await expect(page.locator("#panes")).toBeVisible(SLOW);
  expect(asked.toSorted()).toEqual(["account", post]);
});

test("growth shows its numbers from last time at once, and they go when I sign out", async ({
  page,
}) => {
  test.slow();
  await signIn(page, "/studio/growth/");
  const status = page.locator("#status");
  await expect(page.locator("#growth")).toBeVisible(SLOW);
  await expect(status).toBeEmpty();

  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/studio/growth?*", async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await expect(page.locator("#growth")).toBeVisible();
  await expect(status).toHaveText("Getting the newest numbers…");
  answer();
  await expect(status).toBeEmpty(SLOW);

  const kept = () => page.evaluate(() => localStorage.getItem("last-growth"));
  expect(await kept()).not.toBeNull();
  await page.goto("/studio/account/");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL("/studio/"); // nothing can be read while it's on its way
  await expect.poll(kept).toBeNull();
});

test("a page is fetched as someone is about to open it, and an address that acts isn't", async ({
  page,
}, { project }) => {
  test.skip(project.name === "phone", "there's no pointer to rest on a link");
  const early: string[] = [];
  page.on("request", (request) => {
    if (request.headers()["sec-purpose"]?.startsWith("prefetch")) early.push(request.url());
  });
  await page.goto("/guestbook/");
  await page.getByRole("link", { name: "Continue with Google" }).hover();
  await page.waitForTimeout(1000); // longer than the browser waits before it fetches
  await page.getByRole("link", { name: "Projects" }).first().hover();
  await expect.poll(() => early.map((url) => new URL(url).pathname), SLOW).toEqual(["/projects/"]);
});
