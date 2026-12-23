/**
 * What a reader would notice between two copies of a post. The server counts these for the status bar
 * and the posts list, and the editor highlights the same ones, so the number always matches.
 */
import { diffArrays } from "diff";
import type { Fields } from "./check.ts";
import { renderBlocks } from "./markdown.ts";
import type { openStudio, Post } from "./posts.ts";

/** One paragraph, heading, picture or list, as HTML. One side is missing if it's new, or gone. */
export interface Row {
  before?: string;
  after?: string;
}

/** How many of their words two paragraphs must share for one to be an edit of the other. */
const ALIKE = 0.4;

const tagOf = (html: string) => html.match(/^<(\w+)/)?.[1];
const wordsIn = (html: string) =>
  new Set(html.replace(/<[^>]*>/g, " ").match(/[\p{L}\p{N}]+/gu) ?? []);

/** A heading's id can change because of another heading, which nobody would see. */
const withoutId = (html: string) => html.replace(/^(<h\d) id="[^"]*"/, "$1");

export function areAlike(before: string, after: string) {
  if (tagOf(before) !== tagOf(after)) return false;
  const [a, b] = [wordsIn(before), wordsIn(after)];
  if (!a.size && !b.size) return true; // two pictures
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared / Math.max(a.size, b.size) >= ALIKE;
}

/** Puts each paragraph that went beside the one that took its place, so that a rewrite is one change. */
function pair(gone: string[], added: string[]): Row[] {
  const rows: Row[] = [];
  let [oldest, newest] = [0, 0]; // the first of each that isn't in a row yet
  const pairUpTo = (old: number, now: number) => {
    const [before, after] = [gone.slice(oldest, old), added.slice(newest, now)];
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      rows.push({ before: before[i], after: after[i] });
    }
    [oldest, newest] = [old, now];
  };
  for (const [now, after] of added.entries()) {
    const old = gone.findIndex((before, index) => index >= oldest && areAlike(before, after));
    if (old < 0) continue;
    pairUpTo(old, now); // what's between this pair and the last one
    pairUpTo(old + 1, now + 1);
  }
  pairUpTo(gone.length, added.length);
  return rows;
}

/** Every paragraph of the newer text, with what was there before. */
export async function compareText(from: string, to: string): Promise<Row[]> {
  const [before, after] = await Promise.all([renderBlocks(from), renderBlocks(to)]);
  const parts = diffArrays(before, after, {
    comparator: (a, b) => withoutId(a) === withoutId(b),
  });
  const rows: Row[] = [];
  let gone: string[] = [];
  for (const [index, { value, added, removed }] of parts.entries()) {
    if (removed) {
      gone = value;
      if (!parts[index + 1]?.added) rows.push(...pair(gone, []));
    } else if (added) {
      rows.push(...pair(parts[index - 1]?.removed ? gone : [], value));
    } else rows.push(...value.map((html) => ({ before: html, after: html })));
  }
  return rows;
}

export const isChanged = ({ before, after }: Row) => before !== after;

const DETAILS = ["title", "slug", "description"] as const;

export async function countChanges(from: Fields, to: Fields) {
  const details = DETAILS.filter((field) => from[field] !== to[field]).length;
  if (from.body === to.body) return details;
  return details + (await compareText(from.body, to.body)).filter(isChanged).length;
}

/**
 * How many differences from the live version readers can't see yet. A draft has none. This isn't in
 * posts.ts, because every function that opens a post would then carry the code that draws one.
 */
export async function countWaiting(studio: ReturnType<typeof openStudio>, post: Post) {
  if (!post.live || post.updatedAt <= post.live.at) return 0;
  const copy = await studio.readLive(post);
  return copy ? countChanges(copy, post) : 1;
}
