/** Whether a post is waiting for me: every state of the status bar, and what its buttons do. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { signIn, SLOW } from "./fixtures.ts";

/** Set to a folder to keep a picture of every state, which is how I look at a change before it ships. */
const PICTURES = process.env.PICTURES;

const START = "Good software starts with the person using it.\n\n";
const BODY = `${START}Sit beside them for a morning before you draw a screen.\n\nThen build it.`;
const EDITED = `${START}Sit beside them for a week before you draw a screen.\n\nMost days, the best thing to ship is one less form.`;

const barOf = (page: Page) => page.getByRole("region", { name: "Where this post stands" });

/** Uses the studio's own API, as another window would. */
async function send(page: Page, method: "POST" | "PUT", path: string, data?: object) {
  const headers = { Origin: new URL(page.url()).origin };
  const response = await page.request.fetch(`/api/studio/${path}`, { method, headers, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function change(page: Page, id: string, changes: object) {
  const { version } = await (await page.request.get(`/api/studio/posts/${id}`)).json();
  return send(page, "PUT", `posts/${id}`, { version, changes });
}

/** A finished draft with an address of its own, made without opening the editor. */
async function finished(page: Page, name: string) {
  const { post } = await send(page, "POST", "posts");
  const slug = name.toLowerCase().replaceAll(/\W+/g, "-");
  const fields = { title: name, slug, description: "Notes on useful software.", body: BODY };
  const { version } = await change(page, post.id, fields);
  return { id: post.id as string, slug, version: version as string };
}

/** Checks a state in both looks and at every width, and keeps a picture if asked to. */
async function look(page: Page, name: string, project: string) {
  await page.mouse.move(0, 0);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    if (PICTURES) {
      await page.waitForTimeout(1000); // the preview and its fonts
      await page.screenshot({ path: `${PICTURES}/${project}-${colorScheme}-${name}.png` });
    }
    // The preview is a whole page inside this one, so there are two of some things.
    const { violations } = await new AxeBuilder({ page })
      .exclude("#toast")
      .disableRules(["landmark-unique", "landmark-no-duplicate-main"])
      .analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  }
  // The bar is one row wherever there's room, and two lines of words beside its button on a phone.
  const size = page.viewportSize()!;
  const bar = barOf(page);
  for (const width of [320, 360, 390, 430, 520, 600, 700, 820, 900, 1024, 1280, 1600]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (!(await bar.isVisible())) continue;
    const { height } = (await bar.boundingBox())!;
    const limit = width >= 600 ? 60 : width >= 360 ? 75 : 100;
    expect.soft(height, `${name} at ${width}`).toBeLessThanOrEqual(limit);
    if (PICTURES && project === "desktop") {
      const clip = { x: 0, y: 0, width, height: 60 + height + 1 };
      await page.screenshot({
        path: `${PICTURES}/bar-${name}-${String(width).padStart(4, "0")}.png`,
        clip,
      });
    }
  }
  await page.setViewportSize(size);
}

test("the bar says where a post stands, and publishing can be undone", async ({ page }, {
  project,
}) => {
  test.setTimeout(180_000); // many pages, and the local server is slow the first time
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible(SLOW);
  const title = `Watch before you build, on ${project.name}`;
  const { id, slug } = await finished(page, title);
  const address = `/blog/${slug}/`;
  const publicText = async () => {
    const response = await page.request.get(address);
    return response.ok() ? response.text() : response.status();
  };
  const bar = barOf(page);
  const publish = bar.getByRole("button", { name: "Publish now" });

  await page.goto(`/studio/edit/?id=${id}`);
  await expect(bar).toContainText("This draft is ready for you. It isn’t on your site yet.", SLOW);
  await expect(bar.getByRole("button", { name: "See what changed" })).toBeHidden();
  await look(page, "1-new-draft", project.name);

  // One press, no pop-up. The first time, undoing it takes the post down.
  await publish.click();
  await expect(bar).toContainText("It’s live.", SLOW);
  await expect(bar.getByRole("link", { name: "View post" })).toHaveAttribute("href", address);
  expect(await publicText()).toContain("for a morning");
  await look(page, "2-just-published", project.name);
  await bar.getByRole("button", { name: "Undo" }).click();
  await expect(bar).toContainText("This draft is ready for you.", SLOW);
  expect(await publicText()).toBe(404);
  await publish.click();
  await expect(bar).toContainText("It’s live.", SLOW);

  await page.reload();
  await expect(bar).toContainText("This is live. No changes waiting.", SLOW);
  await expect(publish).toBeHidden();
  await expect(bar.getByRole("button", { name: "Undo" })).toBeHidden();
  await look(page, "3-all-live", project.name);

  // Someone changes two paragraphs and the description.
  await change(page, id, { body: EDITED, description: "Notes on making useful software." });
  await page.reload();
  await expect(bar).toContainText(
    "3 changes are waiting for you. Readers still see the old version.",
    SLOW,
  );
  await look(page, "4-changes-waiting", project.name);
  await bar.getByRole("button", { name: "See what changed" }).click();
  const preview = page.frameLocator("#frame");
  await expect(preview.locator(".prose del").first()).toHaveText("morning", SLOW);
  await expect(preview.locator(".prose ins").first()).toHaveText("week");
  await expect(preview.locator(".description ins")).toHaveText("making ");
  await expect(preview.getByText("Then build it.")).toBeVisible();
  await expect(preview.locator("[data-change]:not([data-half])")).toHaveCount(3);
  await look(page, "5-see-what-changed", project.name);
  await page.getByRole("button", { name: "Next change" }).click();
  await page.locator("#comparing").getByRole("button", { name: "Done" }).click();
  await expect(preview.locator("ins, del")).toHaveCount(0);

  await publish.click();
  await expect(bar).toContainText("It’s live.", SLOW);
  expect(await publicText()).toContain("for a week");
  await bar.getByRole("button", { name: "Undo" }).click();
  await expect(bar).toContainText("3 changes are waiting for you.", SLOW);
  expect(await publicText()).toContain("for a morning");

  // The posts list agrees, and puts it first.
  await page.goto("/studio/");
  const needsYou = page.getByRole("region", { name: "Needs you" });
  await expect(needsYou.getByRole("listitem").filter({ hasText: title })).toContainText(
    "3 changes aren’t live yet",
    SLOW,
  );
  await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("Needs you");
  await look(page, "9-posts-list", project.name);
});

test("a change I haven't seen is shown to me, not published", async ({ page }, { project }) => {
  test.slow();
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible(SLOW);
  const { id, slug } = await finished(page, `One less form, on ${project.name}`);
  const bar = barOf(page);
  const publish = bar.getByRole("button", { name: "Publish now" });
  await page.goto(`/studio/edit/?id=${id}`);
  await expect(bar).toContainText("This draft is ready for you.", SLOW);

  // The change lands just before my press does.
  await page.route(
    `**/posts/${id}/publish`,
    async (route) => {
      await change(page, id, { body: EDITED });
      await route.continue();
    },
    { times: 1 },
  );
  await publish.click();
  await expect(bar).toContainText("You just changed this.", SLOW);
  await expect(bar).toContainText("Not published yet.");
  expect((await page.request.get(`/blog/${slug}/`)).status()).toBe(404);
  await expect(page.frameLocator("#frame").locator(".prose ins").first()).toHaveText("week", SLOW);
  await look(page, "6-changed-meanwhile", project.name);

  await publish.click();
  await expect(bar).toContainText("It’s live.", SLOW);
  expect(await (await page.request.get(`/blog/${slug}/`)).text()).toContain("for a week");
});

test("approving and unpublishing are in a menu of their own", async ({ page }, { project }) => {
  test.slow();
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible(SLOW);
  const { id, slug } = await finished(page, `Start with the user, on ${project.name}`);
  const bar = barOf(page);
  const more = page.getByRole("button", { name: "More" });
  const approve = page.getByRole("button", { name: "Approve for Claude to publish later" });
  const unpublish = page.getByRole("button", { name: "Unpublish…" });
  await page.goto(`/studio/edit/?id=${id}`);
  await expect(bar).toContainText("This draft is ready for you.", SLOW);
  await expect(approve).toBeHidden();
  await more.click();
  await expect(unpublish).toBeHidden();
  await look(page, "7-menu", project.name);
  await approve.click();
  await expect(bar).toContainText("Approved. Claude can publish this version.", SLOW);
  await look(page, "8-approved", project.name);

  // Any edit takes that back.
  await page.getByRole("button", { name: "Post settings", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Description").fill("Another short test.");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(bar).toContainText("This draft is ready for you.", SLOW);

  await bar.getByRole("button", { name: "Publish now" }).click();
  await expect(bar).toContainText("It’s live.", SLOW);
  const answers = [false, true];
  page.on("dialog", (dialog) => (answers.shift() ? dialog.accept() : dialog.dismiss()));
  await more.click();
  await expect(approve).toBeHidden(); // there's nothing left to approve
  await unpublish.click();
  expect((await page.request.get(`/blog/${slug}/`)).status()).toBe(200);
  await more.click();
  await unpublish.click();
  await expect(bar).toContainText("This draft is ready for you.", SLOW);
  expect((await page.request.get(`/blog/${slug}/`)).status()).toBe(404);
});
