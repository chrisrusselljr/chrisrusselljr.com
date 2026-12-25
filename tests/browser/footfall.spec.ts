/** What pages tell Footfall, through this site. Footfall itself is stood in for. */
import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./fixtures.ts";

/** Keeps what the page sends, in the order it was sent. */
function watch(page: Page) {
  const told: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().endsWith("/api/footfall")) return;
    const { events } = request.postDataJSON() as { events: { kind: string; name: string }[] };
    told.push(...events.map(({ kind, name }) => `${kind} ${name}`));
  });
  return told;
}

test("a visit is counted by way of this site, with what someone did", async ({ page, context }) => {
  const told = watch(page);
  await page.goto("/message/");
  await expect.poll(() => told).toEqual(["view /message/"]);
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel(/email/i).first().fill("ada@example.com");
  await page.getByLabel("Your message").fill("Hello!");
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => told).toEqual(["view /message/", "did Sent a message"]);
  expect(await context.cookies()).toEqual([]);
});

test("“Don’t count me” stops it right away, and the privacy page explains it", async ({ page }) => {
  const told = watch(page);
  await page.goto("/privacy/");
  await expect(page.getByText("The pages of one visit are connected")).toBeVisible();
  await expect.poll(() => told).toEqual(["view /privacy/"]);
  await page.getByRole("button", { name: "Don’t count me" }).click();
  await page.evaluate(() => window.footfall?.did("Something"));
  await page.goto("/message/");
  await page.waitForLoadState("networkidle");
  expect(told).toEqual(["view /privacy/"]);
});

test("the studio opens Footfall, and my own visits aren’t counted", async ({ page }) => {
  await signIn(page);
  const told = watch(page);
  await page.goto("/studio/stats/");
  await page.getByRole("button", { name: "See whole visits" }).click();
  await expect(page).toHaveURL(/\?opened$/);
  await page.goto("/message/");
  await page.waitForLoadState("networkidle");
  expect(told).toEqual([]);
});
