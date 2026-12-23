/** What search engines and link previews get. New pages in src/pages are covered by themselves. */
import { existsSync, globSync, readFileSync } from "node:fs";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { INDEXNOW_KEY, NAME, SITE } from "../../src/config.ts";
import { PROJECTS } from "../../src/projects.ts";

const PAGES = globSync("src/pages/**/*.{astro,md}")
  .map((file) => file.replaceAll("\\", "/").replace(/^src\/pages|(index)?\.(astro|md)$/g, ""))
  .map((path) => (path.endsWith("/") ? path : `${path}/`))
  .filter((path) => !path.includes("["));
const PRIVATE = PAGES.filter((path) => path.startsWith("/studio/"));
const PUBLIC = PAGES.filter((path) => !PRIVATE.includes(path) && path !== "/404/");
const POSTS = PUBLIC.filter((path) => /^\/blog\/.+/.test(path));

const content = (page: Page, selector: string) => page.locator(selector).getAttribute("content");
const addresses = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}>([^<]+)</${tag}>`, "g"))].map(([, url]) => url);
const read = async (request: APIRequestContext, path: string) => (await request.get(path)).text();

test("every page has its own title, summary, heading and preview picture", async ({ page }) => {
  const titles = new Set();
  const summaries = new Set();
  const pictures = new Set();
  for (const path of PUBLIC) {
    await page.goto(path);
    const title = await page.title();
    const summary = (await content(page, "meta[name=description]"))!;
    expect(title, path).toContain(NAME);
    // Search results cut off longer ones, and shorter ones say too little.
    expect(title.length, `${path} title`).toBeLessThanOrEqual(70);
    expect(summary.length, `${path} summary`).toBeGreaterThanOrEqual(50);
    expect(summary.length, `${path} summary`).toBeLessThanOrEqual(165);
    await expect(page.locator("h1"), path).toHaveCount(1);

    expect(await page.locator("link[rel=canonical]").getAttribute("href")).toBe(SITE + path);
    expect(await content(page, "meta[name=robots]"), path).not.toContain("noindex");
    expect(await content(page, 'meta[property="og:description"]')).toBe(summary);
    const picture = await content(page, 'meta[property="og:image"]');
    expect((await page.request.get(new URL(picture!).pathname)).ok(), picture!).toBe(true);

    titles.add(title);
    summaries.add(summary);
    pictures.add(picture);
  }
  expect(titles.size).toBe(PUBLIC.length);
  expect(summaries.size).toBe(PUBLIC.length);
  expect(pictures.size).toBe(PUBLIC.length);
});

test("the studio and missing pages stay out of search", async ({ page }) => {
  for (const path of [...PRIVATE, "/no-such-page/", "/blog/no-such-post/"]) {
    await page.goto(path);
    expect(await content(page, "meta[name=robots]"), path).toBe("noindex");
    await expect(page.locator("link[rel=canonical]"), path).toHaveCount(0);
  }
});

test("search engines are told about every public page, and nothing else", async ({ request }) => {
  const posts = addresses(await read(request, "/blog/sitemap.xml"), "loc");
  const writing = ["/blog/", ...POSTS].map((path) => SITE + path);
  expect(posts).toEqual(expect.arrayContaining(writing));

  const feed = await read(request, "/rss.xml");
  for (const path of POSTS) expect(addresses(feed, "link")).toContain(SITE + path);

  const robots = await read(request, "/robots.txt");
  expect(robots).toContain(`${SITE}/sitemap-index.xml`);
  expect(robots).toContain(`${SITE}/blog/sitemap.xml`);
  expect(robots).not.toMatch(/^Disallow: *\//m);

  // The other sitemap is only made by a build, which always comes first in CI.
  const built = "dist/sitemap-0.xml";
  if (!existsSync(built) && !process.env.CI) return;
  const projects = PROJECTS.map(({ slug }) => `/projects/${slug}/`);
  const others = [...PUBLIC.filter((path) => !path.startsWith("/blog/")), ...projects].map(
    (path) => SITE + path,
  );
  expect(addresses(readFileSync(built, "utf8"), "loc").sort()).toEqual(others.sort());
});

test("agents get real addresses, and a date for each change", async ({ request }) => {
  const guide = await read(request, "/llms.txt");
  expect(guide).not.toMatch(/https?:\/\/\S*\{/);
  const example = guide.match(/read_post, or GET \S+(\/blog\/\S+\.md)/)![1];
  expect((await request.get(example)).ok(), example).toBe(true);

  const posts = await (await request.get("/blog/posts.json")).json();
  for (const { updatedAt, publishedAt } of posts) {
    expect(Date.parse(updatedAt)).toBeGreaterThanOrEqual(Date.parse(publishedAt));
  }
  expect(await read(request, "/indexnow.txt")).toBe(INDEXNOW_KEY);
});

test("the home page and posts say who wrote them, in the form search engines read", async ({
  page,
}) => {
  const data = async () =>
    JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);

  await page.goto("/");
  const [profile, website] = await data();
  expect(profile).toMatchObject({ "@type": "ProfilePage", mainEntity: { "@type": "Person" } });
  expect(profile.mainEntity.name).toBe(NAME);
  expect(profile.mainEntity.description).toBe(await content(page, "meta[name=description]"));
  expect(website).toMatchObject({ "@type": "WebSite", url: `${SITE}/` });

  for (const path of POSTS) {
    await page.goto(path);
    const post = await data();
    expect(post).toMatchObject({ "@type": "BlogPosting", mainEntityOfPage: SITE + path });
    expect(post.author).toMatchObject({ name: NAME, url: `${SITE}/` });
    expect(post.author["@id"]).toBe(profile.mainEntity["@id"]);
    expect(Date.parse(post.datePublished)).toBeLessThanOrEqual(Date.parse(post.dateModified));
    expect(post.headline).toBeTruthy();
    expect(post.image).toBe(`${SITE}${path}card.png`);
  }
});

test("pages made on demand have one address, and the same headers as the rest", async ({
  request,
  baseURL,
}) => {
  const short = await request.get("/blog?utm_source=linkedin", { maxRedirects: 0 });
  expect(short.status()).toBe(301);
  expect(short.headers().location).toBe("/blog/?utm_source=linkedin");

  // An address like this one can't be used to send people to another site.
  const trick = await request.get(`${baseURL}//evil.example/blog`, { maxRedirects: 0 });
  expect(trick.headers().location ?? "/").toMatch(/^\/(?!\/)/);

  for (const path of ["/", "/blog/"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  }
});
