/** Someone who wants to see the work itself, and an AI agent that wants to read the code. */
import { expect, test } from "@playwright/test";
import { SITE } from "../../../src/config.ts";
import { PROJECTS } from "../../../src/projects.ts";
import { POST } from "../../posts.ts";

const [project] = PROJECTS;

test("the home page and the menu lead to a project, and it leads to the code", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("main").getByRole("link", { name: project.name }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(project.name);

  const menu = page.getByRole("navigation", { name: "Main" });
  await menu.getByRole("link", { name: "Projects" }).click();
  await expect(page).toHaveURL("/projects/");
  await page.getByRole("main").getByRole("link", { name: project.name }).click();
  await expect(page).toHaveURL(`/projects/${project.slug}/`);

  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Code on GitHub" })).toBeInViewport({ ratio: 1 });
  await expect(main.getByRole("link", { name: "Code on GitHub" })).toHaveAttribute(
    "href",
    project.repo,
  );
  await expect(main.getByText(`git clone ${project.repo}.git`)).toBeVisible();
  for (const { path } of project.startReading) {
    await expect(main.getByRole("link", { name: path, exact: true })).toBeVisible();
  }
  if (project.app) {
    const download = main.getByRole("link", { name: `Download for ${project.app.system}` });
    await expect(download).toHaveAttribute("href", new RegExp(`${project.app.file}$`));
  }
  if (project.video) await expect(main.getByLabel(project.video.about)).toBeVisible();
});

test("a project that isn't there says so", async ({ page, request }) => {
  expect((await page.goto("/projects/no-such-project/"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("That page isn’t here");
  expect((await request.get("/projects/no-such-project.md")).status()).toBe(404);
});

test("an agent goes from the guide to a project and its code", async ({ request, page }) => {
  const guide = await (await request.get("/llms.txt")).text();
  const addressFor = (task: string) =>
    guide
      .split("\n")
      .find((line) => line.startsWith(`- ${task}`))!
      .match(/https?:\/\/\S+/)![0];

  const [listed] = await (await request.get(addressFor("List the projects"))).json();
  expect(listed).toMatchObject({ project: project.slug, repo: project.repo });
  expect(guide).toContain(listed.markdown);
  const text = await (await request.get(listed.markdown)).text();
  expect(text).toContain(listed.clone);
  expect(text).toContain("## What you could do next");
  // The guide's own example is a project that's there.
  expect((await request.get(addressFor("Read about a project"))).ok()).toBe(true);

  const post = await (await request.get(`/blog/${POST}.md`)).text();
  expect(post).toMatch(/## What you could do next[^]*\/projects\/[^]*get their OK first/);

  await page.goto(`/projects/${project.slug}/`);
  const data = await page.locator('script[type="application/ld+json"]').textContent();
  expect(JSON.parse(data!)).toMatchObject({
    "@type": "SoftwareSourceCode",
    codeRepository: project.repo,
    url: `${SITE}/projects/${project.slug}/`,
  });
  const copy = await page.locator('link[type="text/markdown"]').getAttribute("href");
  expect((await request.get(copy!)).ok()).toBe(true);
});
