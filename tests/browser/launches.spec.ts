import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { pathOf } from "../../src/lib/projects.ts";
import { PROJECTS } from "../../src/projects.ts";
import { signIn, SLOW } from "./fixtures.ts";

const [project] = PROJECTS;

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
}

test("I plan a launch, copy a link, and see who came and tried it", async ({ page, browser }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, "/studio/mission-control/");
  await page.getByRole("button", { name: "Plan a launch" }).click(SLOW);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Hacker News")).toBeChecked();
  await dialog.getByLabel("Product Hunt").uncheck();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden(SLOW);
  await expect(page.getByRole("heading", { name: "Where to post it" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy link for Product Hunt" })).toHaveCount(0);

  await page.getByRole("button", { name: "Copy link for Hacker News" }).click();
  await expect(page.locator("#toast")).toContainText("Copied the link for Hacker News.");
  const link = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(link.pathname + link.search).toBe(`${pathOf(project)}?utm_source=hacker-news`);

  // Someone else follows it, and tries the project.
  const visitor = await browser.newContext();
  const theirs = await visitor.newPage();
  await theirs.goto(link.pathname + link.search);
  const button = theirs.locator(`[data-count="try-${project.slug}"]`).first();
  test.skip(!(await button.count()), "this copy's project has nothing to download");
  await button.evaluate((element) => {
    element.addEventListener("click", (event) => event.preventDefault());
    (element as HTMLElement).click();
  });
  const counted = theirs.waitForRequest("**/api/count");
  await theirs.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await counted;
  await visitor.close();

  const row = page.locator("#places").getByRole("row").filter({ hasText: "Hacker News" });
  await expect(async () => {
    await page.reload();
    await expect(row).toContainText(/Hacker News\s*[1-9]\d*\s*[1-9]/);
  }).toPass(SLOW);

  await expectAccessible(page);
  const size = page.viewportSize()!;
  for (const width of [320, 700, 860]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.setViewportSize(size);

  page.on("dialog", (question) => question.accept());
  await page.getByRole("button", { name: "Remove it" }).click();
  await expect(page.getByText("Plan a launch, and you get a link")).toBeVisible(SLOW);
});

test("the studio's menu fits on one line wherever it isn't folded", async ({ page }) => {
  test.slow();
  await signIn(page, "/studio/growth/");
  await expect(page.locator("#growth")).toBeVisible(SLOW);
  for (const width of [860, 1000, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    const tops = await page
      .locator("#links a:visible")
      .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
    expect(new Set(tops).size, `at ${width}px`).toBe(1);
    expect(tops.length).toBeGreaterThan(8);
  }
});
