/** Says what differs between two copies of a post, without repeating the rest. */
import { structuredPatch } from "diff";
import type { Fields } from "./check.ts";

/** A published post has no note, because that's private. */
type Copy = Fields & { note?: string };

/** Comparing gets slow when nearly everything in a long post is different. */
const PATIENCE = 3_000;
const SHORT = ["title", "slug", "description", "note"] as const;

export function compare(from: Copy, to: Copy) {
  const changed: Record<string, { from: string; to: string }> = {};
  for (const field of SHORT) {
    const [before, after] = [from[field], to[field]];
    if (before === undefined || after === undefined || before === after) continue;
    changed[field] = { from: before, to: after };
  }
  const lines = (text: string) => `${text.trimEnd()}\n`;
  // One line around each change is enough to place it, because a line is a whole paragraph.
  const patch = structuredPatch("", "", lines(from.body), lines(to.body), "", "", {
    context: 1,
    timeout: PATIENCE,
  });
  if (!patch) return { same: false, ...changed, body: "Too different to compare. Use get_post." };
  const { hunks } = patch;
  return {
    same: !hunks.length && !Object.keys(changed).length,
    ...changed,
    /** Each part of the text that changed. Lines start with - if they went and + if they're new. */
    body: hunks.map((hunk) => hunk.lines.join("\n")),
  };
}
