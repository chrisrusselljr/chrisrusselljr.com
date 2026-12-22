/** How the studio's pages talk to the functions in netlify/functions. */
import { setOwner } from "../lib/owner";
import { curlQuotes } from "../lib/text";

/** Thrown when I need to sign in first, or my password was wrong. */
export class SignedOut extends Error {}

export interface Draft {
  id: string;
  title: string;
  slug: string;
  description: string;
  body: string;
  /** Claude's private message to me about this draft. */
  note?: string;
  editedBy?: "Chris" | "Claude";
  updatedAt: string;
  live: { slug: string; at: string } | null;
}

/** What the server says about a post after every read or save. */
export interface PostState {
  post: Draft;
  version: string;
  /** Whether a published post has changes that aren't on the site yet. */
  edited: boolean;
  blockers: string[];
  suggestions: string[];
}

/** Paths are inside /api/studio/, unless they start with a slash. */
export async function call<T>(method: string, path: string, body?: object | Blob): Promise<T> {
  const isFile = body instanceof Blob;
  const res = await fetch(path.startsWith("/") ? path : `/api/studio/${path}`, {
    method,
    headers: body && !isFile ? { "Content-Type": "application/json" } : {},
    body: isFile ? body : body && JSON.stringify(body),
  }).catch(() => {
    throw new Error("That didn’t reach the site. Please check your connection and try again.");
  });
  if (res.status === 401 && path !== "session") askToSignIn();
  // Going stale when a session ends is fine: the marker only decides which links show.
  if (res.ok && (path !== "session" || method === "POST")) setOwner(true);
  const error =
    res.status === 429
      ? "That was a lot of tries. Please wait a few minutes and try again."
      : "Something went wrong. Please try again.";
  const data = await res.json().catch(() => ({ error }));
  if (!res.ok) throw new (res.status === 401 ? SignedOut : Error)(curlQuotes(data?.error ?? error));
  return data;
}

/** Opens a new chat in Claude with the first message already written. */
export const askClaude = (message: string) =>
  `https://claude.ai/new?q=${encodeURIComponent(message)}`;

/** Like "5 minutes ago", or the date once it's more than a week old. */
export function timeAgo(date: string) {
  const minutes = Math.round((Date.now() - Date.parse(date)) / 60_000);
  if (minutes < 1) return "just now";
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 24 * 60) return format.format(-Math.round(minutes / 60), "hour");
  if (minutes < 7 * 24 * 60) return format.format(-Math.round(minutes / 60 / 24), "day");
  return new Date(date).toLocaleDateString("en-US", { dateStyle: "medium" });
}

/** Goes to the sign-in form, and comes back here afterwards. */
function askToSignIn() {
  if (location.pathname === "/studio/") return;
  const here = location.pathname + location.search;
  location.replace(`/studio/?next=${encodeURIComponent(here)}`);
}

/** Finds an element that the page is known to have. */
export const find = <T extends HTMLElement>(selector: string, within: ParentNode = document) =>
  within.querySelector<T>(selector)!;

/** Makes an element. Text is always set as text, never as HTML. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}
