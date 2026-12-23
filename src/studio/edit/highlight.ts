/** Marks what changed inside the preview: new words are underlined, and words that went are struck out. */
import { diffWordsWithSpace } from "diff";
import { areAlike, isChanged, type Row } from "../../../netlify/lib/posts/changes";
import { make } from "../api";

/** Turns compared paragraphs into the page's HTML. What went stays in its place. */
export function highlight(rows: Row[]) {
  return rows.flatMap((row) => (isChanged(row) ? mark(row) : [row.after!])).join("");
}

function mark({ before, after }: Row): string[] {
  if (before === undefined) return [whole(after!, "added")];
  if (after === undefined) return [whole(before, "removed")];
  const both = [whole(before, "removed", true), whole(after, "added")];
  if (!areAlike(before, after)) return both;
  const [old, now] = [parse(before), parse(after)];
  if (old.textContent !== now.textContent) {
    markWords(old.textContent, now);
    now.dataset.change = "edited";
    return [now.outerHTML];
  }
  // The same words, so it's a picture, a link or the formatting.
  if (now.querySelector("img, video")) return both;
  return [whole(after, "restyled")];
}

/** `isHalf` is for one that went with another in its place, because together they're one change. */
function whole(html: string, change: "added" | "removed" | "restyled", isHalf = false) {
  const element = parse(html);
  element.toggleAttribute("data-half", isHalf);
  element.dataset.change = change;
  if (change !== "restyled" && /^(P|H\d)$/.test(element.tagName)) {
    const inner = make(change === "added" ? "ins" : "del");
    inner.append(...element.childNodes);
    element.append(inner);
  }
  return element.outerHTML;
}

function parse(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content.firstElementChild as HTMLElement;
}

/** Marks the words in an element that weren't in the older text, and puts back the ones that went. */
export function markWords(before: string, element: HTMLElement) {
  const { ownerDocument } = element;
  const walker = ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const waiting: Text[] = [];
  while (walker.nextNode()) waiting.push(walker.currentNode as Text);

  /** Where a word that went belongs: after the last one that's still there. */
  let last: ChildNode | undefined;
  for (const { value, added, removed } of diffWordsWithSpace(before, element.textContent)) {
    if (removed) {
      const gone = ownerDocument.createElement("del");
      gone.textContent = value;
      if (last) last.after(gone);
      else if (waiting.length) waiting[0].before(gone);
      else element.append(gone);
      last = gone;
      continue;
    }
    for (let left = value.length; left > 0 && waiting.length;) {
      const text = waiting[0];
      if (text.length > left) waiting.splice(1, 0, text.splitText(left));
      waiting.shift();
      left -= text.length;
      if (!text.data.trim()) continue; // the space between two items of a list
      last = text;
      if (!added) continue;
      const isNew = ownerDocument.createElement("ins");
      text.replaceWith(isNew);
      isNew.append(text);
      last = isNew;
    }
  }
}
