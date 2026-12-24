/** Letting someone else in: I send a link, they make their own passkey, and I can take it back. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { forgetLimits, PASSWORD, signIn, SLOW } from "../fixtures.ts";
import { OWNER } from "../../../src/config.ts";

test.skip(({ browserName }) => browserName === "webkit", "Safari can't sign in to a local copy");

test.beforeEach(forgetLimits);

/** Checks a page for people using a screen reader, in both looks, and for small phones. */
async function check(page: Page) {
  // Not the toast, which may be fading out. Nor while a button's colors ease under the mouse.
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const { violations } = await new AxeBuilder({ page }).exclude("#toast").analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  }
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.setViewportSize(size);
}

test("I invite a writer, who joins and drafts, and then I remove them", async ({
  page,
  browser,
  baseURL,
}, { project }) => {
  test.slow(); // the local server prepares each page the first time it's opened
  const name = `Sam on ${project.name}`;
  page.on("dialog", (dialog) => dialog.accept());

  await signIn(page, "/studio/people/");
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Make an invite link" }).click();
  await expect(page.getByRole("link", { name: "Email it" })).toHaveAttribute("href", /^mailto:/);
  const link = await page.getByLabel("Invite link").inputValue();

  const theirs = await browser.newContext({ baseURL });
  const sam = await theirs.newPage();
  await theirs.credentials.install(); // their own device, with nothing on it yet
  await sam.goto(link);
  await expect(sam.getByRole("heading", { name: `Hi ${name}` })).toBeVisible(SLOW);
  await expect(sam.getByText("a writer")).toBeVisible();
  await check(sam);
  await sam.getByRole("button", { name: "Make my passkey" }).click();
  await expect(sam.getByRole("heading", { name: "Posts" })).toBeVisible(SLOW);
  await expect(sam.getByRole("link", { name: "People" })).toBeHidden();

  await sam.getByRole("button", { name: "New post" }).click();
  await sam.getByRole("textbox", { name: "Title" }).fill(`Written by ${name}`);
  await expect(sam.getByRole("status").first()).toHaveText("Saved");
  await sam.getByRole("textbox", { name: "Post" }).fill("Words.");
  await sam.getByRole("button", { name: "Post settings", exact: true }).click();
  await sam.getByRole("dialog").getByLabel("Description").fill("A short test.");
  await sam.getByRole("button", { name: "Done" }).click();
  await expect(sam.getByText(`This draft is ready for ${OWNER}.`)).toBeVisible(SLOW);
  await expect(sam.getByRole("button", { name: "Publish now" })).toBeHidden();
  await expect(sam.getByRole("button", { name: "More" })).toBeHidden();

  await page.goto("/studio/");
  // Looks at the whole page, so that a failure says what was there instead.
  await expect(page.getByRole("main")).toContainText(`Written by ${name}`, SLOW);
  const draft = page
    .getByRole("region", { name: "Needs you" })
    .getByRole("listitem")
    .filter({ hasText: `Written by ${name}` });
  await expect(draft).toContainText(`${name} edited`);

  await page.goto("/studio/people/");
  await expect(page.getByText(`${name} joined as a writer`)).toBeVisible();
  await page.getByLabel(`What ${name} can do`).selectOption("Admin");
  await expect(page.locator("#toast")).toContainText("is now an admin", SLOW);
  await check(page);
  const row = page.locator("#everyone > li").filter({ hasText: name });
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);

  await sam.goto("/studio/");
  await sam.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(sam.getByText("That passkey doesn’t work here")).toBeVisible(SLOW);
  await theirs.close();

  const visitor = await browser.newPage({ baseURL });
  await visitor.goto(link);
  await expect(visitor.getByText("expired or been used")).toBeVisible();
  await visitor.context().close();
});

test("I make an access token for a script, and delete it", async ({ page }, { project }) => {
  test.slow();
  const name = `Script on ${project.name}`;
  page.on("dialog", (dialog) => dialog.accept());
  await signIn(page, "/studio/account/");
  await page.getByText("New token").click();
  await page.getByLabel("What it’s for").fill(name);
  await page.getByRole("button", { name: "Make a token" }).click();
  const made = page.getByLabel("Your new token");
  await expect(made).toHaveValue(/^crjs_/, SLOW);
  const authorization = `Bearer ${await made.inputValue()}`;
  await check(page);

  const use = () =>
    page.request.post("/mcp", {
      headers: { authorization, accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
  expect((await use()).status()).toBe(200);
  const row = page.getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("Can read and write drafts. Works until", SLOW);
  await row.getByRole("button", { name: "Delete" }).click();
  await expect(row).toHaveCount(0, SLOW);
  expect((await use()).status()).toBe(401);
});

test("once I've used a passkey I can turn my password off, and back on", async ({ page }) => {
  test.slow();
  page.on("dialog", (dialog) => dialog.accept());
  await signIn(page, "/studio/account/");
  await page.getByRole("button", { name: "Sign out", exact: true }).click(SLOW);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible(SLOW);
  await signIn(page, "/studio/account/"); // now with the passkey
  await expect(page.getByText("Add a second passkey, such as a YubiKey")).toBeVisible(SLOW);
  await expect(page.getByText("Signed in with a passkey")).toBeVisible();
  await expect(page.getByText("Signed in with this")).toBeVisible();
  await check(page);

  // The first try is told that my sign-in is too old, and the page then uses my passkey itself.
  const confirm = { error: "Please use your passkey to confirm it's you.", confirm: true };
  await page.route(
    "**/api/studio/account/passkeys",
    (route) => route.fulfill({ status: 403, json: confirm }),
    { times: 1 },
  );
  const again = page.waitForRequest("**/api/studio/challenge");
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await again;
  await expect(page.getByText("This device already has a passkey here.")).toBeVisible(SLOW);

  // An earlier browser's run may have turned it off already.
  const turnOff = page.getByRole("button", { name: "Turn off the password" });
  const turnOn = page.getByRole("button", { name: "Turn on the password" });
  if (await turnOff.isVisible()) await turnOff.click();
  await turnOn.click(SLOW);
  await turnOff.click(SLOW);
  await expect(turnOn).toBeVisible(SLOW);
  await expect(page.getByText("If you ever lose every passkey")).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByText("Use a password").click();
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("The password is turned off")).toBeVisible(SLOW);
});

test("I name a passkey, and can clear its name", async ({ page, context }) => {
  test.slow();
  await signIn(page); // so that my passkey exists
  await context.clearCookies();
  await signIn(page, "/studio/account/");
  const ways = page.locator("#ways");
  const rename = ways.getByRole("button", { name: "Rename" });
  const box = page.getByLabel("Name for this passkey");
  await rename.click(SLOW);
  await expect(box).toBeFocused();
  await check(page);
  await box.fill("YubiKey");
  await box.press("Enter");
  await expect(ways.getByText("YubiKey", { exact: true })).toBeVisible(SLOW);
  await expect(page.getByText("YubiKey, on this browser")).toBeVisible();
  await expect(rename).toBeFocused();
  await check(page);

  await rename.click();
  await box.fill("Something else");
  await box.press("Escape");
  await expect(ways.getByText("YubiKey", { exact: true })).toBeVisible();
  await rename.click();
  await box.fill("");
  await ways.getByRole("button", { name: "Save" }).click();
  await expect(ways.getByText("YubiKey", { exact: true })).toBeHidden(SLOW);
});

test("on a phone the studio's pages open from a menu", async ({ page }) => {
  await signIn(page, "/studio/account/");
  await page.setViewportSize({ width: 320, height: 640 });
  const menu = page.getByRole("button", { name: "Menu" });
  const posts = page.getByRole("link", { name: "Posts", exact: true });
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(posts).toBeHidden();
  await menu.click();
  await expect(posts).toBeVisible();
  await check(page);
  await page.setViewportSize({ width: 320, height: 640 });

  await page.keyboard.press("Escape");
  await expect(posts).toBeHidden();
  await expect(menu).toBeFocused();
  await menu.click();
  await posts.click();
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible(SLOW);
  await expect(posts).toBeHidden();
});
