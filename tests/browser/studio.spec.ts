import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signIn, SLOW } from "./fixtures.ts";

test("I write a draft, watch the preview, and publish it", async ({ page, browser }, testInfo) => {
  test.slow(); // the local server prepares each page the first time it's opened
  const { name } = testInfo.project; // both sizes share one blog, so each needs its own post
  const title = `A post from ${name}`;
  const address = `/blog/a-post-from-${name}/`;

  await signIn(page);
  await page.getByRole("button", { name: "New post" }).click();

  await page.getByRole("textbox", { name: "Title" }).fill(title);
  await page.getByRole("textbox", { name: "Title" }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Post" })).toBeFocused();
  await page.keyboard.type("/head");
  await page.getByRole("option", { name: "Heading", exact: true }).click();
  await page.keyboard.type("Why");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Because.");
  await expect(page.getByRole("status").first()).toHaveText("Saved");

  // The preview is the real page, and only I can see it.
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.frameLocator("#frame");
  await expect(preview.getByRole("heading", { name: title })).toBeVisible();
  await expect(preview.getByRole("heading", { name: "Why" })).toBeVisible();
  const visitor = await (await browser.newContext()).newPage();
  expect((await visitor.goto(address))?.status()).toBe(404);

  const bar = page.getByRole("region", { name: "Where this post stands" });
  const publish = bar.getByRole("button", { name: "Publish now" });
  await expect(bar).toContainText("This draft isn’t ready to publish yet. Add a description.");
  await expect(publish).toBeDisabled();
  await bar.getByRole("button", { name: "Open post settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Post settings" });
  await dialog.getByLabel("Description").fill("A short test.");
  await expect(preview.getByText("A short test.")).toBeAttached();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).exclude("#frame").analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  }
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(bar).toContainText("This draft is ready for you. It isn’t on your site yet.");
  await publish.click();
  await expect(bar).toContainText("It’s live.", SLOW);
  await expect(bar.getByRole("link", { name: "View post" })).toHaveAttribute("href", address);

  await visitor.goto("/blog/");
  await visitor.getByRole("link", { name: title }).click();
  await expect(visitor).toHaveURL(address);
  await expect(visitor.getByText("Because.")).toBeVisible();
  await expect(visitor.getByRole("link", { name: "Edit this post" })).toBeHidden();
  await visitor.context().close();

  await page.goto(address);
  await page.getByRole("link", { name: "Edit this post" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(title);
});

test("when a draft changes somewhere else while I type, I choose which to keep", async ({
  page,
  baseURL,
}) => {
  test.slow();
  await signIn(page);
  await page.getByRole("button", { name: "New post" }).click();
  const title = page.getByRole("textbox", { name: "Title" });
  const status = page.getByRole("status").first();
  const warning = page.getByRole("alert").filter({ hasText: "changed somewhere else" });
  await title.fill("First");
  await expect(status).toHaveText("Saved");

  const api = `/api/studio/posts/${new URL(page.url()).searchParams.get("id")}`;
  const read = async () => (await page.request.get(api)).json();
  /** Types a title, and saves another one from somewhere else just before mine arrives. */
  async function typeDuring(mine: string, theirs: string) {
    let isFirst = true;
    await page.route(`**${api}`, async (route) => {
      if (route.request().method() !== "PUT" || !isFirst) return route.continue();
      isFirst = false;
      const data = { version: (await read()).version, changes: { title: theirs } };
      const saved = await page.request.put(api, { data, headers: { Origin: baseURL! } });
      expect(saved.status()).toBe(200);
      await route.continue();
    });
    await title.fill(mine);
    await expect(warning).toBeVisible({ timeout: 20_000 }); // four trips to the server
    await expect(status).toHaveText("Not saved");
    await expect(title).toHaveValue(mine);
    expect((await read()).post.title).toBe(theirs);
  }

  await typeDuring("Mine", "Theirs");
  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect(warning).toBeHidden();
  await expect(status).toHaveText("Saved");
  expect((await read()).post.title).toBe("Mine");

  await typeDuring("Mine again", "Theirs again");
  await page.getByRole("button", { name: "Use the newer version" }).click();
  await expect(warning).toBeHidden();
  await expect(title).toHaveValue("Theirs again");
  await expect(status).toHaveText("Saved");

  // Both wrote the same thing, so there's nothing left to save.
  await typeDuring("The same", "The same");
  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect(warning).toBeHidden();
  await expect(status).toHaveText("Saved");
});
