import { expect, type Locator, type Page, test } from "@playwright/test";
import { signIn, SLOW } from "./fixtures.ts";

/** Opens a dropdown as I would, and checks that its list doesn't cover the box I just pressed. */
async function expectListClearOfBox(page: Page, select: Locator) {
  await select.click();
  const options = select.getByRole("option");
  await expect(options.first()).toBeVisible();
  await options
    .first()
    .evaluate((option) =>
      Promise.all(
        option.parentElement!.getAnimations({ subtree: true }).map(({ finished }) => finished),
      ),
    );
  // A long list scrolls, so this looks for the rows that are on screen, not for every row there is.
  const { box, rows } = await select.evaluate((select) => {
    const { left, right, top, bottom } = select.getBoundingClientRect();
    const isRow = (y: number) =>
      document.elementFromPoint((left + right) / 2, y)?.tagName === "OPTION";
    return {
      box: { top, bottom },
      rows: Array.from({ length: innerHeight }, (_, y) => y).filter(isRow),
    };
  });
  const isBelow = rows[0] >= box.bottom;
  expect(isBelow || rows.at(-1)! <= box.top).toBe(true);
  const first = (await options.first().boundingBox())!;
  expect(first.x).toBeGreaterThanOrEqual(0);
  expect(first.x + first.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.keyboard.press("Escape");
  await expect(options.first()).toBeHidden();
  return isBelow;
}

test("every dropdown in the studio opens clear of its box", async ({ page }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  await signIn(page, "/studio/growth/");
  await expect(page.locator("#growth")).toBeVisible(SLOW);
  expect(await expectListClearOfBox(page, page.getByLabel("Show"))).toBe(true);
  await page.getByRole("button", { name: "Add numbers" }).click();
  const linked = page.getByLabel("Page of your site it linked to");
  await linked.evaluate((select: HTMLSelectElement) => {
    for (let at = 1; at <= 20; at++) select.add(new Option(`/page-${at}/`));
  });
  await expectListClearOfBox(page, linked);
  // Even with the box in the middle of a short window.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 480 });
  await linked.evaluate((select) => select.scrollIntoView({ block: "center" }));
  await expectListClearOfBox(page, linked);
  await page.setViewportSize(size);

  await page.goto("/studio/stats/");
  expect(await expectListClearOfBox(page, page.getByLabel("Show"))).toBe(true);
  await page.goto("/studio/replies/");
  expect(await expectListClearOfBox(page, page.getByLabel("Who can reply"))).toBe(true);
  await page.goto("/studio/people/");
  await expectListClearOfBox(page, page.getByLabel("They’re"));
  await page.goto("/studio/account/");
  await page.getByText("New token").click();
  await expectListClearOfBox(page, page.getByLabel("Works for"));
});

test("I pick from a dropdown with the mouse, then with the keyboard", async ({ page }) => {
  test.slow();
  await signIn(page, "/studio/growth/");
  await expect(page.locator("#growth")).toBeVisible(SLOW);
  const time = page.getByLabel("Show");
  const asked = (days: number) =>
    page.waitForRequest((request) => request.url().includes(`growth?days=${days}`));

  const month = asked(30);
  await time.click();
  await time.getByRole("option", { name: "the last 30 days" }).click();
  await month;
  await expect(time).toHaveValue("30");

  const year = asked(365);
  await time.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await year;
  await expect(time).toHaveValue("365");
  await expect(time).toBeFocused();

  // One click goes straight from an open list to the next one.
  await page.locator(".range").evaluate((label) => {
    const another = label.cloneNode(true) as HTMLElement;
    another.querySelector("select")!.ariaLabel = "Another";
    label.before(another);
  });
  const another = page.getByLabel("Another");
  await time.click();
  await another.click();
  await expect(another.getByRole("option").first()).toBeVisible();
  await expect(time.getByRole("option").first()).toBeHidden();

  // A long address is cut short, and stays inside its box.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add numbers" }).click();
  const linked = page.getByLabel("Page of your site it linked to");
  await linked.evaluate((select: HTMLSelectElement) => {
    select.add(new Option("/blog/a-very-long-address-for-a-post-about-everything/", "long"));
    select.value = "long";
  });
  const { width: room } = (await page.locator("#share").boundingBox())!;
  expect((await linked.boundingBox())!.width).toBeLessThanOrEqual(room);
});
