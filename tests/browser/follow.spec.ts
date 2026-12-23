/** Ways to follow me: at the end of a post, and after someone says hello. */
import { expect, test } from "@playwright/test";
import { LINKEDIN, X, X_NAME } from "../../src/config.ts";
import { FIRST_POST } from "../helpers/posts.ts";
import { forgetLimits } from "./fixtures.ts";

test.beforeEach(forgetLimits);

test("the end of a post says where to follow me", async ({ page }) => {
  await page.goto(`/blog/${FIRST_POST}/`);
  const end = page.getByRole("region", { name: "Read next" });
  for (const [name, address, count] of [
    ["LinkedIn", LINKEDIN, "follow-linkedin"],
    ...(X ? [["X", X, "follow-x"]] : []),
  ]) {
    const link = end.getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("href", address);
    await expect(link).toHaveAttribute("data-count", count);
  }

  const share = await page.locator("[aria-label='Share on X']").getAttribute("href");
  expect(new URL(share!).searchParams.get("via")).toBe(X_NAME || null);
});

test("a thank-you offers to stay in touch, and other messages don't", async ({ page }, {
  project,
}) => {
  await page.goto("/guestbook/");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your note").fill(`Following along on ${project.name}`);
  await page.getByRole("button", { name: "Sign the guestbook" }).click();
  const toast = page.locator("#toast");
  const follow = toast.getByRole("link", { name: "Follow me on LinkedIn" });
  await expect(follow).toHaveAttribute("href", LINKEDIN);
  await expect(follow).toHaveAttribute("data-count", "follow-linkedin");
  await expect(follow).toHaveAttribute("target", "_blank");

  // The same message is used again for everything else, so nothing may be left over.
  await page.getByRole("link", { name: "Email", exact: true }).click();
  const write = toast.getByRole("link", { name: "Or write to me here" });
  await expect(write).toHaveAttribute("target", "");
  await expect(write).toHaveAttribute("data-count", "");
});
