/** My own Claude: I connect it once, it drafts a post, and I finish it. */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, type Page, test } from "@playwright/test";
import { forgetLimits, signIn, SLOW } from "../fixtures.ts";

test.skip(({ browserName }) => browserName === "webkit", "Safari can't sign in to a local copy");

test.beforeEach(forgetLimits);

const CALLBACK = "http://localhost:4398/callback"; // nothing listens here, so the page is made up

/** Does what Claude does when I add the site to it, using only what the site says about itself. */
async function connect(page: Page, canPublish: boolean) {
  const { request } = page;
  const refused = await request.post("/mcp");
  expect(refused.status()).toBe(401);
  const metadata = refused.headers()["www-authenticate"].match(/resource_metadata="(.+)"/)![1];
  const { resource, authorization_servers } = await (await request.get(metadata)).json();
  const server = await (
    await request.get(`${authorization_servers[0]}/.well-known/oauth-authorization-server`)
  ).json();
  const app = await (
    await request.post(server.registration_endpoint, { data: { redirect_uris: [CALLBACK] } })
  ).json();

  const secret = randomBytes(32).toString("base64url");
  await page.route(`${CALLBACK}*`, (route) => route.fulfill({ body: "Back in Claude" }));
  const asked = new URLSearchParams({
    response_type: "code",
    client_id: app.client_id,
    redirect_uri: CALLBACK,
    code_challenge: createHash("sha256").update(secret).digest("base64url"),
    code_challenge_method: "S256",
    state: "abc",
  });
  const { pathname } = new URL(server.authorization_endpoint);
  await signIn(page, `${pathname}?${asked}`);
  await expect(page.getByText("You’ll be sent back to localhost:4398")).toBeVisible(SLOW);
  await page.getByLabel("Publish and unpublish").setChecked(canPublish);
  await expect(page.getByLabel("See who and what can get in")).not.toBeChecked();
  await page.getByLabel("Look after the guestbook").setChecked(canPublish);
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByText("Back in Claude")).toBeVisible();

  const back = new URL(page.url()).searchParams;
  expect(back.get("state")).toBe("abc");
  const tokens = await request.post(server.token_endpoint, {
    form: {
      grant_type: "authorization_code",
      code: back.get("code")!,
      redirect_uri: CALLBACK,
      code_verifier: secret,
    },
  });
  const { access_token } = await tokens.json();
  const headers = { Authorization: `Bearer ${access_token}` };
  const claude = new Client({ name: "Claude", version: "1.0.0" });
  await claude.connect(
    new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers } }),
  );
  return claude;
}

/** Removes Claude in the studio. Each test ends with this, because the next one shares the studio. */
async function disconnect(page: Page) {
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/studio/account/");
  const button = page.getByRole("button", { name: "Disconnect" });
  const row = page.getByRole("listitem").filter({ has: button });
  await row.getByRole("button").click();
  await expect(row).toHaveCount(0);
}

/** Uses a tool, and fails the test if it didn't work. */
async function run(claude: Client, name: string, input: object) {
  const { content, isError } = await claude.callTool({ name, arguments: { ...input } });
  const [first] = content as { type: string; text: string; mimeType?: string }[];
  expect(isError, first.text).toBeFalsy();
  return first;
}

test("Claude drafts a post, I see it change as I watch, and only I can publish it", async ({
  page,
}, { project }) => {
  test.slow(); // the local server prepares the editor the first time it's opened
  const claude = await connect(page, false);
  const use = async (name: string, input: object) =>
    JSON.parse((await run(claude, name, input)).text);

  const title = `Drafted by Claude on ${project.name}`;
  const draft = await use("create_draft", {
    title,
    body: "Agents do the work.",
    note: "Check the second line.",
  });
  const preview = await page.request.get(draft.previewUrl);
  expect(preview.headers()["content-security-policy"]).toBe("frame-ancestors 'self'");
  await page.goto(draft.editUrl); // the link Claude gives me
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(title);
  await expect(page.getByText("Check the second line.")).toBeVisible();

  const body = "Agents do the work. People decide.";
  await use("update_draft", { id: draft.id, version: draft.version, body });
  // The editor looks for changes every five seconds.
  await expect(page.locator("#toast")).toContainText("Claude Code updated this draft", SLOW);
  await expect(page.getByRole("textbox", { name: "Post" })).toHaveText(body);

  const { tools } = await claude.listTools();
  expect(tools.map(({ name }) => name)).not.toContain("publish_post");

  // Then I change my mind about the whole thing.
  await disconnect(page);
  await expect(claude.listTools()).rejects.toThrow();
});

test("Claude adds a picture to a draft and checks how it looks, in a browser of its own", async ({
  page,
  browser,
  browserName,
  baseURL,
}, testInfo) => {
  const { project } = testInfo;
  test.setTimeout(240_000); // several pages, and each is slow the first time on the local server
  const claude = await connect(page, false);
  const use = async (name: string, input: object = {}) =>
    JSON.parse((await run(claude, name, input)).text);

  // Claude's shell and browser have never signed in.
  const own = await browser.newContext({ ...project.use, baseURL });
  const { url, command } = await use("get_upload_link");
  expect(command).toContain("Content-Type: image/");
  const uploaded = await own.request.post(url, {
    // Netlify's local server decodes images from base64 without having encoded them first.
    data: readFileSync("public/images/share.png", "base64"),
    headers: { "Content-Type": "image/png" },
  });
  expect(uploaded.ok(), await uploaded.text()).toBe(true);
  const image = await uploaded.json();
  expect((await run(claude, "view_image", { image: image.url })).mimeType).toBe("image/webp");

  const title = `Checked by Claude on ${project.name}`;
  const { id, version, previewUrl } = await use("create_draft", { title, body: "Look at this." });
  await use("edit_draft", {
    id,
    version,
    find: "Look at this.",
    replace: `## Where I **write**\n\n![The studio](${image.url} "My desk")`,
  });
  const view = await own.newPage();
  await view.goto(previewUrl);
  await expect(view).toHaveURL(/\/studio\/\?next=/);

  await view.goto((await use("get_preview_link", { id })).url);
  await expect(view.getByRole("heading", { level: 1 })).toHaveText(title);
  const picture = view.getByRole("img", { name: "The studio" });
  await picture.scrollIntoViewIfNeeded();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(view.getByRole("figure")).toContainText("My desk");
  await expect(view.getByRole("heading", { name: "Where I write" })).toBeVisible();
  await expect(view.getByText("Back to editing")).toHaveCount(0);

  const links = await use("check_links", { id });
  expect(links).toMatchObject({ checked: 1, broken: [] });

  // From an app with no browser, it can still see the draft. That needs Chromium to be installed.
  if (browserName === "chromium") {
    for (const device of ["desktop", "phone"]) {
      const { content } = await claude.callTool({ name: "see_draft", arguments: { id, device } });
      const [about, seen] = content as unknown as Record<"text" | "mimeType" | "data", string>[];
      expect(about.text).toContain("parts 1 to");
      expect(seen.mimeType).toBe("image/jpeg");
      await testInfo.attach(`draft-${device}`, {
        body: Buffer.from(seen.data, "base64"),
        contentType: "image/jpeg",
      });
    }
    const looks = [
      ["see_draft", { id, heading: "where i write", device: "phone" }, "down from"],
      ["see_share_card", { id }, "/share/"],
    ] as const;
    for (const [name, input, says] of looks) {
      const { content } = await claude.callTool({ name, arguments: input });
      const [about, seen] = content as unknown as Record<"text" | "data", string>[];
      expect(about.text).toContain(says);
      const body = Buffer.from(seen.data, "base64");
      await testInfo.attach(name, { body, contentType: "image/jpeg" });
    }
    const wrong = { id, heading: "Not there" };
    const { content } = await claude.callTool({ name: "see_draft", arguments: wrong });
    expect(JSON.stringify(content)).toContain("“Where I write”");
  }

  // The link was only as good as the connection it came from.
  await disconnect(page);
  await view.reload();
  await expect(view).toHaveURL(/\/studio\/\?next=/);
  await own.close();
});
