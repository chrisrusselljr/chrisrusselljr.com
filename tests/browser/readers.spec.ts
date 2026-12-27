/** Being asked to be remembered, and asking for new posts by email. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { forgetLimits, NEW_HERE, signIn, SLOW } from "./fixtures.ts";

test.use(NEW_HERE);
test.beforeEach(forgetLimits);

const notice = (page: Page) => page.getByRole("complementary", { name: "Can I remember you?" });
async function answer(page: Page, name: string) {
  await notice(page).getByRole("button", { name }).click();
  await expect(notice(page)).toBeHidden(); // it's saved
}
const saved = (page: Page) => page.evaluate(() => Object.keys(localStorage));

async function checkAccess(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
}

test("someone who says no isn't asked again, and nothing but the answer is saved", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(notice(page)).toBeVisible();
  // It fades in, and its text is too faint to read until it has.
  await notice(page).evaluate((element) =>
    Promise.all(element.getAnimations().map(({ finished }) => finished)),
  );
  await checkAccess(page);
  const [no, yes] = await notice(page).getByRole("button").all();
  await expect(yes).toHaveText("Yes, remember me");
  expect((await yes.boundingBox())!.x).toBeGreaterThan((await no.boundingBox())!.x);
  const look = (button: typeof yes) =>
    button.evaluate((element) => {
      const { color, backgroundColor, borderColor } = getComputedStyle(element);
      return [color, backgroundColor, borderColor, element.getBoundingClientRect().width];
    });
  await page.mouse.move(0, 0);
  expect(await look(yes)).toEqual(await look(no)); // neither answer is pushed

  await answer(page, "No, thanks");
  expect(await context.cookies()).toEqual([]);
  expect(await saved(page)).toEqual(["remember-me"]);
  await page.goto("/blog/");
  await page.waitForTimeout(2000);
  await expect(notice(page)).toBeHidden();
});

test("a browser that asks not to be tracked is never asked", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true }),
  );
  await page.goto("/");
  await page.waitForTimeout(2000);
  await expect(notice(page)).toBeHidden();
});

test("such a browser has nothing to choose on the privacy page", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true }),
  );
  await page.goto("/privacy/");
  await expect(page.getByText("so you aren’t counted or remembered")).toBeVisible(SLOW);
  await expect(page.locator("#choices").getByRole("button")).toHaveCount(0);
});

test("I see what someone who said yes did, and they can undo it", async ({
  page,
  browser,
  baseURL,
}, { project }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  const email = `grace-${project.name}@example.org`;
  await page.goto("/");
  await answer(page, "Yes, remember me");

  await page.goto("/blog/");
  await page.getByLabel("Your email for new posts").fill(email);
  await page.getByRole("button", { name: "Keep me posted" }).click();
  await expect(page.getByText("You’re on the list")).toBeVisible();
  // Browsers can clear this and keep the cookie, and then they're still remembered.
  await page.evaluate(() => localStorage.clear());
  await page.goto("/privacy/");
  await expect(page.getByText("I remember you in this browser.")).toBeVisible();

  const mine = await (await browser.newContext({ baseURL })).newPage();
  await signIn(mine, "/studio/contacts/");
  const contact = mine.getByRole("listitem").filter({ hasText: email });
  await expect(contact).toContainText("Wants new posts by email");
  await checkAccess(mine);
  await contact.getByRole("link", { name: "See their visits" }).click();
  await expect(mine.getByRole("heading", { name: email })).toBeVisible(SLOW);
  await expect(mine.getByRole("listitem").filter({ hasText: "/blog/" })).toBeVisible();
  await checkAccess(mine);
  await mine.goto("/studio/stats/");
  await expect(mine.getByRole("link", { name: email })).toBeVisible(SLOW);
  await checkAccess(mine);
  await mine.setViewportSize({ width: 360, height: 700 });
  expect(await mine.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await page.getByRole("button", { name: "Forget me" }).click();
  await expect(page.getByText("You’re counted, but not remembered.")).toBeVisible();
  await mine.reload();
  await expect(mine.getByRole("heading", { name: "Readers you can remember" })).toBeVisible(SLOW);
  await expect(mine.getByRole("link", { name: email })).toHaveCount(0);
  await mine.context().close();
});

test("I can delete a reader, and see what an AI agent did", async ({ page, browser, baseURL }, {
  project,
}) => {
  test.slow();
  const email = `joan-${project.name}@example.org`;
  await page.goto("/blog/");
  await answer(page, "Yes, remember me");
  await page.getByLabel("Your email for new posts").fill(email);
  await page.getByRole("button", { name: "Keep me posted" }).click();
  await expect(page.getByText("You’re on the list")).toBeVisible();
  const name = `Heron ${project.name}`;
  const asked = await page.request.post("/api/agents/token", { data: { name } });
  expect(asked.status()).toBe(201);

  const mine = await (await browser.newContext({ baseURL })).newPage();
  await signIn(mine, "/studio/stats/");
  await expect(mine.getByRole("link", { name })).toBeVisible(SLOW);
  await mine.clock.setFixedTime(Date.now() + 20 * 60_000); // “20 minutes ago” is wider than “just now”
  await mine.reload();
  await expect(mine.locator("#agents")).toContainText("20 minutes ago", SLOW);
  const size = mine.viewportSize()!;
  await mine.setViewportSize({ width: 320, height: 700 }); // their tables fit the smallest phone
  expect(await mine.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await mine.setViewportSize(size);
  await mine.getByRole("link", { name }).click(SLOW);
  await expect(mine.getByText("It reserved this name")).toBeVisible(SLOW);
  await expect(mine.getByRole("listitem").filter({ hasText: "get_token" })).toBeVisible();
  await checkAccess(mine);

  await mine.goto("/studio/stats/");
  await mine.getByRole("link", { name: email }).click(SLOW);
  mine.on("dialog", (dialog) => dialog.accept());
  await mine.getByRole("button", { name: "Delete everything about them" }).click(SLOW);
  await expect(mine).toHaveURL("/studio/stats/", SLOW);
  await mine.goto("/studio/contacts/");
  await expect(mine.getByRole("heading", { name: "Contacts" })).toBeVisible();
  await expect(mine.getByText("Loading…")).toHaveCount(0);
  await expect(mine.getByText(email)).toHaveCount(0);
  await mine.context().close();
});
