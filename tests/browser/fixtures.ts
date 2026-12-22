import { existsSync, globSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

/** Someone who's never been here, for test.use(). They're asked whether I can remember them. */
export const NEW_HERE = { storageState: { cookies: [], origins: [] } };

export const PASSWORD = "only-ever-used-in-tests";
/** My make-believe passkey, kept for as long as the local server's store. */
export const PASSKEY = join(tmpdir(), "chrisrusselljr-passkey.json");
export const CAUGHT_EMAILS = join(tmpdir(), "chrisrusselljr-caught-emails.jsonl");

interface Email {
  to: string;
  subject: string;
  text: string;
  reply_to?: string;
}

/** Every email the site has tried to send during this run, oldest first. */
export function caughtEmails(): Email[] {
  return readFileSync(CAUGHT_EMAILS, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

/** Starts a new day for the daily limits, so that one test's notes don't count against the next. */
export function forgetLimits() {
  const days = globSync(".netlify/blobs-serve/{entries,metadata}/*/*/daily");
  for (const day of days) rmSync(day, { recursive: true });
}

/** Signing in takes several requests, and the local server is slow to answer each one. */
export const SLOW = { timeout: 20_000 };

/** Signs me in with a make-believe passkey. The password lets me add it once, and later tests reuse it. */
export async function signIn(page: Page, next = "/studio/") {
  await usePasskeys(page);
  const isNew = !existsSync(PASSKEY);
  if (isNew) {
    test.slow();
    await page.goto("/studio/");
    await page.getByText("Use a password").click();
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("link", { name: "Add a passkey" }).click(SLOW);
    await page.getByRole("button", { name: "Add a passkey" }).click(SLOW);
    await expect(page.getByText("Passkey added")).toBeVisible(SLOW);
    const [passkey] = await page.context().credentials.get();
    writeFileSync(PASSKEY, JSON.stringify(passkey));
    await page.goto(next);
  } else {
    await page.goto(`/studio/?next=${encodeURIComponent(next)}`);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  }
  await expect(page).toHaveURL(next, SLOW);
}

/** Gives this browser a make-believe device for passkeys, holding mine if it's been made. */
async function usePasskeys(page: Page) {
  const { credentials } = page.context();
  if (existsSync(PASSKEY) && !(await credentials.get()).length) {
    const { rpId, ...passkey } = JSON.parse(readFileSync(PASSKEY, "utf8"));
    // A real device counts up each time, and the site refuses one that goes back.
    await credentials.create(rpId, { ...passkey, signCount: Math.floor(Date.now() / 1000) });
  }
  await credentials.install();
}
