/** Says what differs between two copies of a post, without repeating the rest. */
import { structuredPatch } from "diff";
import type { Fields } from "./check.ts";

const SHORT = ["title", "slug", "description"] as const;

export function compare(from: Fields, to: Fields) {
  const changed: Record<string, { from: string; to: string }> = {};
  for (const field of SHORT) {
    if (from[field] !== to[field]) changed[field] = { from: from[field], to: to[field] };
  }
  const lines = (text: string) => `${text.trimEnd()}\n`;
  // One line around each change is enough to place it, because a line is a whole paragraph.
  const { hunks } = structuredPatch("", "", lines(from.body), lines(to.body), "", "", {
    context: 1,
  });
  return {
    same: !hunks.length && !Object.keys(changed).length,
    ...changed,
    /** Each part of the text that changed. Lines start with - if they went and + if they're new. */
    body: hunks.map((hunk) => hunk.lines.join("\n")),
  };
}
