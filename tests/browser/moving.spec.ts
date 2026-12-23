/** What moves: a post from one address to another, and the videos inside one. */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SITE } from "../../src/config.ts";
import { signIn, SLOW } from "./fixtures.ts";

/** Uses the studio's own API as whoever is signed in on this page. */
async function send(page: Page, method: "POST" | "PUT", path: string, data?: object | string) {
  const headers: Record<string, string> = { Origin: new URL(page.url()).origin };
  // Netlify's local server decodes files from base64 without having encoded them first.
  if (typeof data === "string") headers["Content-Type"] = "image/png";
  const response = await page.request.fetch(`/api/studio/${path}`, { method, headers, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function publish(page: Page, changes: object, id?: string) {
  const post = id
    ? await (await page.request.get(`/api/studio/posts/${id}`)).json()
    : await send(page, "POST", "posts");
  const path = `posts/${post.post.id}`;
  const { version } = await send(page, "PUT", path, { version: post.version, changes });
  await send(page, "POST", `${path}/publish`, { version });
  return post.post.id as string;
}

test("a post that moved is found at its old address, and feeds don't show it twice", async ({
  page,
}, { project }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible(SLOW);
  const [old, now] = [`old-${project.name}`, `new-${project.name}`];
  const title = `Moved on ${project.name}`;
  const id = await publish(page, { title, slug: old, description: "A test.", body: "Here." });

  // I change the address in the studio, and publish again.
  await page.goto(`/studio/edit/?id=${id}`);
  await expect(page.getByRole("status").first()).toHaveText("On the site", SLOW);
  await page.getByRole("button", { name: "Publish…" }).click(SLOW);
  const dialog = page.getByRole("dialog", { name: "Publish" });
  await expect(dialog.getByText("The old address will lead to it")).toBeHidden();
  await dialog.getByLabel("Address").fill(now);
  await expect(dialog.getByText("The old address will lead to it")).toBeVisible();
  await dialog.getByRole("button", { name: "Publish changes" }).click();
  await expect(page.locator("#toast")).toContainText("It’s on your site.", SLOW);

  const ends = ["/", ".md", "/card.png"];
  for (const end of ends) {
    const moved = await page.request.get(`/blog/${old}${end}?utm_source=x`, { maxRedirects: 0 });
    expect(moved.status()).toBe(301);
    expect(moved.headers().location).toBe(`/blog/${now}${end}?utm_source=x`);
  }
  await page.goto(`/blog/${old}/`);
  await expect(page).toHaveURL(`/blog/${now}/`);
  await expect(page.locator("link[rel=canonical]")).toHaveAttribute("href", `${SITE}/blog/${now}/`);

  const read = async (path: string) => (await page.request.get(path)).text();
  const sitemap = await read("/blog/sitemap.xml");
  expect(sitemap).toContain(`/blog/${now}/`);
  expect(sitemap).not.toContain(`/blog/${old}/`);
  const items = (await read("/rss.xml")).split("<item>").filter((item) => item.includes(title));
  expect(items).toHaveLength(1);
  expect(items[0]).toContain(`<link>${SITE}/blog/${now}/</link>`);
  expect(items[0]).toContain(`<guid isPermaLink="true">${SITE}/blog/${old}/</guid>`);
});

test("a video plays silently on screen, but waits for people who ask for less motion", async ({
  page,
}, { project }) => {
  test.slow();
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible(SLOW);
  const upload = crypto.randomUUID();
  await send(
    page,
    "POST",
    `videos?upload=${upload}&part=0`,
    readFileSync("tests/clip.mp4", "base64"),
  );
  const poster = readFileSync("public/images/share.png", "base64");
  const { url } = await send(page, "POST", `videos?upload=${upload}`, poster);
  const slug = `video-${project.name}`;
  const body = `First.\n\n![Colors changing](${url} "A test")\n\nLast.`;
  await publish(page, { title: `Video on ${project.name}`, slug, description: "A test.", body });

  // The browser for these tests can't play H.264, so this only notes that it was asked to.
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = async function () {
      this.dataset.played = "yes";
    };
  });
  const video = page.getByLabel("Colors changing");
  for (const reducedMotion of ["reduce", "no-preference"] as const) {
    await page.emulateMedia({ reducedMotion });
    await page.goto(`/blog/${slug}/`);
    await video.scrollIntoViewIfNeeded();
    await expect(video).toBeVisible();
    await expect(page.getByRole("figure")).toContainText("A test");
    expect(
      await video.evaluate((video: HTMLVideoElement) => [
        video.controls,
        video.muted,
        video.playsInline,
        video.autoplay,
      ]),
    ).toEqual([true, true, true, false]);
    if (reducedMotion === "reduce") {
      await page.waitForTimeout(500);
      await expect(video).not.toHaveAttribute("data-played");
    } else await expect(video).toHaveAttribute("data-played", "yes");
  }
  const part = await page.request.get(url, { headers: { Range: "bytes=4-7" } });
  expect([part.status(), await part.text()]).toEqual([206, "ftyp"]);

  // Agents and search engines are told that it's a video, and where to find it.
  const markdown = await (await page.request.get(`/blog/${slug}.md`)).text();
  const { origin } = new URL(page.url());
  expect(markdown).toContain(`[Video: Colors changing](${origin}${url} "A test")`);
  const data = await page.locator('script[type="application/ld+json"]').textContent();
  const [found] = JSON.parse(data!).video;
  expect(found).toMatchObject({
    "@type": "VideoObject",
    name: "A test",
    description: "Colors changing",
    contentUrl: SITE + url,
    thumbnailUrl: SITE + url.replace(".mp4", ".webp"),
  });
  expect(Date.parse(found.uploadDate)).toBeLessThanOrEqual(Date.now());
  expect((await page.request.get(new URL(found.thumbnailUrl).pathname)).ok()).toBe(true);
});

test("I approve a version in the studio, and typing takes that back", async ({ page }) => {
  test.slow();
  await signIn(page);
  await page.getByRole("button", { name: "New post" }).click();
  const title = page.getByRole("textbox", { name: "Title" });
  await title.fill("Approve me");
  await title.press("Enter");
  await expect(page.getByRole("textbox", { name: "Post" })).toBeFocused();
  await page.keyboard.type("Words.");
  await page.getByRole("button", { name: "Publish…" }).click(SLOW);
  const dialog = page.getByRole("dialog", { name: "Publish" });
  const approve = dialog.getByRole("button", { name: "Approve this version" });
  await expect(approve).toBeDisabled();
  await dialog.getByLabel("Description").fill("A short test.");
  await expect(approve).toBeEnabled(SLOW);
  await approve.click();
  await expect(dialog.getByRole("button", { name: "Approved" })).toBeDisabled(SLOW);
  await expect(page.getByRole("status").first()).toHaveText("Approved, not on the site yet");

  await dialog.getByLabel("Description").fill("Another short test.");
  await expect(approve).toBeEnabled(SLOW);
  await expect(page.getByRole("status").first()).toHaveText("Draft saved");
});
