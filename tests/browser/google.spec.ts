import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { ada } from "../helpers/google.ts";
import { POST } from "../helpers/posts.ts";
import { caughtEmails, forgetLimits, NEW_HERE, signIn as openStudio, SLOW } from "./fixtures.ts";

test.beforeEach(async ({ page }) => {
  forgetLimits();
  test.slow(); // the local server prepares each page the first time it's opened
  // Playwright can't catch a redirect on its way, so this takes the site's answer, checks that it
  // leads to Google, and shows a stand-in for Google's own page with its two ways back.
  await page.route("**/api/visitor/google?*", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const google = new URL(response.headers()["location"]);
    expect(google.host).toBe("accounts.google.com");
    const asked = google.searchParams;
    const link = (text: string, answer: Record<string, string>) => {
      const back = new URLSearchParams({ state: asked.get("state")!, ...answer });
      return `<a href="${asked.get("redirect_uri")}?${back}">${text}</a> `;
    };
    await route.fulfill({
      contentType: "text/html",
      headers: { "Set-Cookie": response.headers()["set-cookie"] },
      body:
        link(ada.name, { code: asked.get("nonce")! }) + link("Cancel", { error: "access_denied" }),
    });
  });
});

const signIn = async (page: Page) => {
  await page.getByRole("link", { name: "Continue with Google" }).click();
  await page.getByRole("link", { name: ada.name }).click();
  await expect(page.getByText(`Posting as ${ada.name}`)).toBeVisible();
};

async function checkLook(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.setViewportSize(size);
}

test("a guest signs in with Google, keeps what they wrote, and signs out", async ({ page }, {
  project,
}) => {
  const text = `Signed in, from ${project.name}`;
  await page.goto("/guestbook/");
  await checkLook(page);
  await page.getByLabel("Your note").fill(text);
  await signIn(page);

  await expect(page).toHaveURL("/guestbook/");
  await expect(page.getByLabel("Your note")).toHaveValue(text);
  await expect(page.getByLabel("Your note")).toBeFocused();
  await expect(page.getByLabel("Your name")).toBeHidden();
  await checkLook(page);

  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  const note = page.getByRole("listitem").filter({ hasText: text });
  await expect(note).toContainText("Ada Lovelace");
  await expect(note).toContainText("via Google");
  await expect(note).not.toContainText(ada.email);
  expect(caughtEmails().at(-1)).toMatchObject({ reply_to: ada.email });

  await page.reload();
  const remove = note.getByRole("button", { name: "Delete" });
  await expect(remove).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(remove).toBeHidden();
  await expect(page.getByLabel("Your name")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Your name")).toBeEnabled();
  await expect(page.getByText("Posting as")).toBeHidden();
});

test("a reader replies with Google", async ({ page }, { project }) => {
  const text = `Replying from ${project.name}`;
  await page.goto(`/blog/${POST}/`);
  await signIn(page);
  await expect(page).toHaveURL(`/blog/${POST}/`);
  await checkLook(page);
  await page.getByLabel("Your reply").fill(text);
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  const reply = page.getByRole("listitem").filter({ hasText: text });
  await expect(reply).toContainText("Via Google");

  await reply.getByRole("button", { name: "Delete" }).click();
  await page.getByLabel("Your reply").focus(); // second thoughts
  await expect(reply.getByRole("button", { name: "Delete the reply from" })).toBeVisible();
  await reply.getByRole("button", { name: "Delete" }).click();
  await reply.getByRole("button", { name: "Delete for good?" }).click();
  await expect(reply).toHaveCount(0);
  await page.reload();
  await expect(page.locator("#replies-status")).not.toContainText("Loading");
  await expect(reply).toHaveCount(0);
});

test("someone changes their mind at Google, and types a name instead", async ({ page }) => {
  await page.goto("/guestbook/");
  await page.getByLabel("Your note").fill("Second thoughts");
  await page.getByRole("link", { name: "Continue with Google" }).click();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page.getByLabel("Your note")).toHaveValue("Second thoughts");
  await expect(page.getByLabel("Your name")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a sign-in that ran out keeps the note, and says what to do", async ({ page }) => {
  await page.goto("/guestbook/");
  await signIn(page);
  await page.context().clearCookies();
  await page.getByLabel("Your note").fill("Took my time");
  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  await expect(page.getByText("Your sign-in ran out")).toBeVisible();
  await expect(page.getByLabel("Your note")).toHaveValue("Took my time");
  await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByLabel("Your name")).toBeVisible();
});

test("nothing from Google is left in the address", async ({ page }) => {
  await page.goto("/guestbook/?error=access_denied&state=made-up"); // how Netlify sends people back
  await expect(page).toHaveURL("/guestbook/");
});

test("a failed sign-in says so", async ({ page }) => {
  await page.goto("/api/visitor/google/done?code=made-up&state=made-up");
  await expect(page).toHaveURL("/guestbook/");
  await expect(page.getByRole("alert")).toContainText("Google didn’t sign you in");
});

const notice = (page: Page) => page.getByRole("complementary", { name: "Can I remember you?" });
const cookieNames = async (page: Page) =>
  (await page.context().cookies()).map(({ name }) => name).sort();
const SIGNED_IN = ["__Host-signed-in", "__Host-visitor"];

test("after a no, signing in lasts, and turns on no visit tracking", async ({ page }) => {
  await page.goto("/guestbook/");
  await expect(page.getByText("you’ll stay signed in on this browser")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await signIn(page);
  expect(await cookieNames(page)).toEqual(SIGNED_IN);
  const [{ expires }] = await page.context().cookies();
  expect(expires * 1000 - Date.now()).toBeGreaterThan(360 * 86_400_000);

  // Safari deletes what scripts save after a week, and they're still signed in.
  await page.evaluate(() => {
    const answer = localStorage.getItem("remember-me")!;
    localStorage.clear();
    localStorage.setItem("remember-me", answer);
  });
  await page.goto("/blog/");
  await expect(face(page)).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(notice(page)).toBeHidden();
  await page.goto("/privacy/");
  await expect(page.getByText("You’re counted, but not remembered.")).toBeVisible(SLOW);
  expect(await cookieNames(page)).toEqual(SIGNED_IN);
});

test.describe("someone new", () => {
  test.use(NEW_HERE);

  test("signs in without answering, isn't remembered, and is still asked", async ({ page }) => {
    await page.goto("/guestbook/");
    await signIn(page);
    await expect(notice(page)).toBeVisible(SLOW);
    await notice(page).evaluate((element) =>
      // once it's done fading in
      Promise.all(element.getAnimations().map(({ finished }) => finished)),
    );
    await checkLook(page);
    expect(await cookieNames(page)).toEqual(SIGNED_IN);
    await notice(page).getByRole("button", { name: "Yes, remember me" }).click();
    await expect(notice(page)).toBeHidden(SLOW);
    const { kept } = await (await page.request.get("/api/reader")).json();
    expect(kept.account.name).toBe(ada.name);
  });

  test("isn't bound by the yes of whoever used this browser before", async ({ page }) => {
    await page.goto("/guestbook/");
    // The yes is still noted here, but the server has let go of that person's history.
    await page.evaluate(() =>
      localStorage.setItem("remember-me", `yes ${Date.now() + 86_400_000}`),
    );
    await signIn(page);
    await expect(notice(page)).toBeVisible(SLOW);
  });

  test("says yes and signs in, and I see who they are until they're forgotten", async ({
    page,
    browser,
    baseURL,
  }) => {
    await page.goto("/guestbook/");
    await notice(page).getByRole("button", { name: "Yes, remember me" }).click();
    await expect(notice(page)).toBeHidden(SLOW);
    await signIn(page);
    await page.goto("/privacy/");
    await expect(page.getByText("I remember you in this browser.")).toBeVisible(SLOW);

    const mine = await (await browser.newContext({ baseURL })).newPage();
    await mine.route("https://*.googleusercontent.com/**", (route) => route.abort());
    await openStudio(mine, "/studio/stats/");
    await mine.getByRole("link", { name: ada.name }).click(SLOW);
    await expect(mine.getByRole("heading", { name: ada.name })).toBeVisible(SLOW);
    await expect(mine.getByText("Linked Google")).toBeVisible();
    await checkLook(mine);

    await page.getByRole("button", { name: "Forget me" }).click();
    await expect(page.getByText("You’re counted, but not remembered.")).toBeVisible(SLOW);
    await mine.goto("/studio/stats/");
    await expect(mine.getByRole("heading", { name: "Readers you can remember" })).toBeVisible(SLOW);
    await expect(mine.getByRole("link", { name: ada.name })).toHaveCount(0);
    await mine.context().close();
  });
});

const face = (page: Page) => page.getByRole("button", { name: `Signed in as ${ada.name}` });

test("the menu shows who's signed in on every page, at every size, and signs them out", async ({
  page,
}) => {
  await page.goto("/guestbook/");
  await expect(face(page)).toBeHidden();
  await signIn(page);
  await page.goto("/");
  await expect(face(page).locator("img")).toHaveAttribute("src", /^\/api\/visitor\/picture/);
  const nav = page.getByRole("navigation", { name: "Main" });
  const size = page.viewportSize()!;
  for (const width of [320, 360, 375, 680, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    expect((await nav.boundingBox())!.height, `at ${width}px`).toBe(44);
    await face(page).click();
    const menu = (await page.getByRole("region", { name: "Your Google sign-in" }).boundingBox())!;
    expect(menu.x, `at ${width}px`).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width, `at ${width}px`).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize(size);

  await face(page).click();
  await expect(page.getByText(ada.email)).toBeVisible();
  await checkLook(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("You’re signed out")).toBeVisible();
  await expect(face(page)).toBeHidden();
  await page.reload();
  await expect(face(page)).toBeHidden();
});

test("signing out in the menu gives the form its name back", async ({ page }) => {
  await page.goto("/guestbook/");
  await signIn(page);
  await face(page).click();
  await page
    .getByRole("region", { name: "Your Google sign-in" })
    .getByRole("button", { name: "Sign out" })
    .click();
  await expect(page.getByLabel("Your name")).toBeEnabled();
  await expect(page.getByText("Posting as")).toBeHidden();
});

test("signing in fills in a message, and what's already typed stays", async ({ page }) => {
  await page.goto("/message/");
  await page.getByLabel("Your message").fill("Can we talk?");
  await page.getByRole("link", { name: "Continue with Google" }).click();
  await page.getByRole("link", { name: ada.name }).click();
  await expect(page).toHaveURL("/message/");
  await expect(page.getByLabel("Your name")).toHaveValue(ada.name);
  await expect(page.getByLabel("Your email")).toHaveValue(ada.email);
  await expect(page.getByLabel("Your message")).toHaveValue("Can we talk?");
  await checkLook(page);

  await page.getByLabel("Your email").fill("work@example.com");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Message sent.")).toBeVisible();
  expect(caughtEmails().at(-1)).toMatchObject({ reply_to: "work@example.com" });
});
