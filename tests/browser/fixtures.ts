import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
