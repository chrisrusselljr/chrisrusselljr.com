import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { makeSpreadsheet } from "../spreadsheet.ts";
import { signIn, SLOW } from "./fixtures.ts";

const date = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000);
const isoDay = (daysAgo: number) => date(daysAgo).toISOString().slice(0, 10);
const usDay = (daysAgo: number) => date(daysAgo).toLocaleDateString("en-US", { timeZone: "UTC" });

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
}

test("I add numbers from elsewhere, and see how far I've flown", async ({ page }, { project }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  await signIn(page, "/studio/growth/");
  await expect(page.getByRole("heading", { name: "Following you" })).toBeVisible(SLOW);

  await page.getByRole("button", { name: "Add numbers" }).click();
  const dialog = page.getByRole("dialog");
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await expect(dialog.getByLabel("Day").first()).toHaveValue(today);
  const saved = dialog.getByRole("status");
  await dialog.getByLabel("LinkedIn", { exact: true }).fill("1200");
  await dialog.getByLabel("X", { exact: true }).fill("40");
  await dialog.getByRole("button", { name: "Save followers" }).click();
  await expect(saved).toHaveText("Saved.", SLOW);

  const post = `A demo from ${project.name}`;
  await dialog.getByLabel("Its address").fill(`https://x.com/me/status/${project.name}`);
  await dialog.getByLabel("What it was about").fill(post);
  await dialog.getByLabel("Impressions or views").fill("321");
  await dialog.getByRole("button", { name: "Save post" }).click();
  await expect(saved).toContainText("Add the same address again", SLOW);

  const file = makeSpreadsheet({
    ENGAGEMENT: [
      ["Date", "Impressions", "Engagements"],
      [usDay(2), "700", "12"],
      [usDay(1), "834", "20"],
    ],
  });
  await dialog.getByLabel("The .xlsx file").setInputFiles({
    name: "export.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await file.arrayBuffer()),
  });
  await dialog.getByRole("button", { name: "Save what’s in it" }).click();
  await expect(saved).toHaveText(/^Saved 2 days \(.+ to .+\) and 0 posts\.$/, SLOW);
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Close" }).click();

  await expect(page.locator("#next")).toContainText("You’re flying the airliner");
  const impressions = page.getByRole("figure").filter({ hasText: "LinkedIn impressions" });
  await expect(impressions).toContainText("1,534");
  const chart = impressions.getByRole("slider");
  await chart.focus();
  await chart.press("ArrowLeft");
  await expect(chart).toHaveAttribute("aria-valuetext", /834 impressions/);

  await expectAccessible(page);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.setViewportSize(size);

  const row = page.getByRole("row").filter({ hasText: post });
  await expect(row).toContainText("321");
  page.on("dialog", (question) => question.accept());
  await row.getByRole("button", { name: `Remove ${post}` }).click();
  await expect(row).toHaveCount(0, SLOW);
});

test("one page's growth, and a file of every day", async ({ page }) => {
  test.slow();
  await signIn(page, "/studio/growth/");
  await expect(page.locator("#growth")).toBeVisible(SLOW);
  await page.request.post("/api/studio/growth", {
    headers: { origin: new URL(page.url()).origin },
    data: { shares: [{ url: "https://x.com/me/status/9", day: isoDay(0), page: "/resume/" }] },
  });
  await page.reload();
  await page.getByRole("button", { name: "/resume/" }).click(SLOW);
  await expect(page.getByLabel("for this page")).toHaveValue("/resume/");
  await expect(page.getByRole("heading", { name: "Following you" })).toBeHidden(SLOW);
  await expect(page.getByRole("link", { name: "X post" })).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download as a spreadsheet" }).click();
  expect((await download).suggestedFilename()).toBe("growth.csv");
});

test("I connect Google Search, after changing my mind once", async ({ page }) => {
  test.slow();
  // Stands in for Google's own page, with its two ways back.
  await page.route("https://accounts.google.com/**", async (route) => {
    const asked = new URL(route.request().url()).searchParams;
    expect(asked.get("scope")).toBe("https://www.googleapis.com/auth/webmasters.readonly");
    const link = (text: string, answer: Record<string, string>) => {
      const back = new URLSearchParams({ state: asked.get("state")!, ...answer });
      return `<a href="${asked.get("redirect_uri")}?${back}">${text}</a> `;
    };
    await route.fulfill({
      contentType: "text/html",
      body: link("Allow", { code: "search-console" }) + link("Cancel", { error: "access_denied" }),
    });
  });
  await signIn(page, "/studio/growth/");
  const connect = page.getByRole("button", { name: "Connect Google Search" });
  const row = page.getByRole("listitem").filter({ hasText: "Google Search" });
  const chart = page.getByRole("figure").filter({ hasText: "Google" }).first();
  await connect
    .or(row.getByText(/Updated/))
    .first()
    .waitFor(SLOW);
  test.skip(!(await connect.isVisible()), "another size of screen has connected it already");

  await connect.click();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page.locator("#status")).toHaveText(/Google Search wasn’t connected/, SLOW);
  await expect(page).toHaveURL("/studio/growth/");
  await expectAccessible(page);

  await connect.click();
  await page.getByRole("link", { name: "Allow" }).click();
  await expect(row).toContainText("Updated just now", SLOW);
  await expect(connect).toHaveCount(0);
  await expect(chart).toContainText("2,000");
  await expect(page).toHaveURL("/studio/growth/");
});
