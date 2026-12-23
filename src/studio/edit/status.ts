/** What the edit page's status bar says about where a post stands. */
import { OWNER } from "../../config.ts";
import type { PostState } from "../api.ts";

type Look = "waiting" | "live" | "approved" | "draft";

/** What the page knows that the server doesn't. */
export interface OnThisPage {
  /** There's a newer version that I haven't dealt with. */
  clash: boolean;
  /** The last save didn't work. */
  isUnsaved: boolean;
  /** I published it, and nothing has changed since. */
  justPublished: boolean;
  /** Who changed the post while I was looking at it, if I haven't been able to check it yet. */
  changedBy: string | null;
  mayPublish: boolean;
}

/** Whether readers already see all of it. */
export const isOut = ({ post, changes }: PostState) => post.live !== null && !changes;

/** How the bar looks, what's true, and what that means or what to do. */
export function describe(state: PostState, page: OnThisPage): [Look, string, string?] {
  const { live, approvedAt } = state.post;
  const { clash, isUnsaved, justPublished, changedBy, mayPublish } = page;
  const who = mayPublish ? "you" : OWNER;
  if (clash)
    return ["waiting", "Someone else changed this draft.", "Choose which version to keep."];
  if (isUnsaved)
    return ["waiting", "Your last changes aren’t saved yet.", "Readers can’t see them."];
  if (isOut(state)) {
    return justPublished
      ? ["live", "It’s live."]
      : ["live", "This is live.", "No changes waiting."];
  }
  if (changedBy) {
    return ["waiting", `${changedBy} just changed this.`, "Not published yet."];
  }
  if (approvedAt) return ["approved", "Approved.", "Claude can publish this version."];
  const missing = state.blockers.join(" ");
  if (live) {
    const changes = state.changes === 1 ? "1 change is" : `${state.changes} changes are`;
    const detail = ["Readers still see the old version.", missing].filter(Boolean).join(" ");
    return ["waiting", `${changes} waiting for ${who}.`, detail];
  }
  const place = mayPublish ? "your" : "the";
  if (state.isReady)
    return ["waiting", `This draft is ready for ${who}.`, `It isn’t on ${place} site yet.`];
  if (state.needsYou)
    return ["waiting", "This draft is waiting for you.", `To publish it: ${missing}`];
  return ["draft", "This draft isn’t ready yet.", missing];
}
