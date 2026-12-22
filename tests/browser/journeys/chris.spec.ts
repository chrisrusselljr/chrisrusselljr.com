/** Me, looking after the site. Writing and publishing a post is in studio.spec.ts. */
import { expect, test } from "@playwright/test";
import { forgetLimits, PASSWORD, signIn } from "../fixtures.ts";

// The sign-in cookie needs https, which every browser but Safari waives for a local copy.
test.skip(({ browserName }) => browserName === "webkit", "Safari can't sign in to a local copy");

test.beforeEach(forgetLimits);

test("signing in says what went wrong", async ({ page, context }) => {
  await page.goto("/studio/");
  const signInButton = page.getByRole("button", { name: "Sign in" });
  await page.getByLabel("Password").fill("not my password");
  await signInButton.click();
  await expect(page.getByText("That password isn’t right.")).toBeVisible();

  await page.route("**/api/studio/session", (route) => route.fulfill({ status: 429 }), {
    times: 1,
  });
  await signInButton.click();
  await expect(page.getByText("Please wait a few minutes")).toBeVisible();

  await context.setOffline(true);
  await signInButton.click();
  await expect(page.getByText("check your connection")).toBeVisible();
  await context.setOffline(false);

  await page.getByLabel("Password").fill(PASSWORD);
  await signInButton.click();
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible();
});

test("a page that needs a sign-in brings me back to it", async ({ page, context }) => {
  await signIn(page, "/studio/stats/");
  await expect(page.getByText("Page views by day")).toBeVisible();

  await context.clearCookies(); // two weeks later
  await page.reload();
  await expect(page).toHaveURL("/studio/?next=%2Fstudio%2Fstats%2F");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Page views by day")).toBeVisible();
});

test("what I type while offline is saved once I'm back", async ({ page, context }) => {
  test.slow(); // the local server prepares the editor the first time it's opened
  await signIn(page);
  await page.getByRole("button", { name: "New post" }).click();
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeFocused();
  await context.setOffline(true);
  await title.fill("Written on a plane");
  const status = page.getByRole("status").first();
  await expect(status).toContainText("check your connection");

  await context.setOffline(false);
  await expect(status).toHaveText("Draft saved");
  await page.reload();
  await expect(title).toHaveValue("Written on a plane");
});

test("signing out says so when it doesn't work", async ({ page, context }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible();
  const signOut = page.getByRole("button", { name: "Sign out" });
  await context.setOffline(true);
  await signOut.click();
  await expect(page.locator("#toast")).toContainText("check your connection");

  await context.setOffline(false);
  await signOut.click();
  await expect(page.getByLabel("Password")).toBeVisible({ timeout: 15_000 });
});
