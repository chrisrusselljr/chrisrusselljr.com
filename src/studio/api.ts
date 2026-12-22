/** How the studio's pages talk to the functions in netlify/functions. */

export interface Draft {
  id: string;
  title: string;
  slug: string;
  description: string;
  body: string;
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

export async function call<T>(method: string, path: string, body?: object | Blob): Promise<T> {
  const isFile = body instanceof Blob;
  const res = await fetch(`/api/studio/${path}`, {
    method,
    headers: body && !isFile ? { "Content-Type": "application/json" } : {},
    body: isFile ? body : body && JSON.stringify(body),
  });
  if (res.status === 401 && path !== "session") askToSignIn();
  const data = await res.json().catch(() => ({ error: "Something went wrong. Please try again." }));
  if (!res.ok) throw new Error(data.error);
  return data;
}

/** Goes to the sign-in form, and comes back here afterwards. */
function askToSignIn() {
  if (location.pathname === "/studio/") return;
  const here = location.pathname + location.search;
  location.replace(`/studio/?next=${encodeURIComponent(here)}`);
}

/** Finds an element that the page is known to have. */
export const find = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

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
