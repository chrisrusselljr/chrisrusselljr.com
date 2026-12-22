import { globSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

export const PASSWORD = "only-ever-used-in-tests";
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

export async function signIn(page: Page, next = "/studio/") {
  await page.goto(`/studio/?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(next);
}
