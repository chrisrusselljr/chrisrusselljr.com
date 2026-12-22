/**
 * Who's signed in with Google, for every part of a page that shows it. The sign-in itself is in a
 * cookie that scripts can't read. All that's kept here is that there might be one, so that everyone
 * else's visits don't have to ask the server.
 */
const SIGNED_IN = "visitor";
const TEXT = "unsent";

export interface Visitor {
  name: string;
  email?: string;
  /** Their Google picture, by way of this site. */
  picture?: string;
}

/** The ids of what they wrote come with it, so that they can delete those. */
type Follower = (visitor: Visitor | null, wrote: string[]) => void;

/** How someone who has just been to Google came back. Taken off the address, since it's been used. */
export const cameBack = { "#signed-in": "signed-in", "#sign-in-failed": "failed" }[location.hash];
// Netlify adds what Google sent to the address too.
if (cameBack || new URLSearchParams(location.search).has("state")) {
  history.replaceState(null, "", location.pathname);
}

let now: Parameters<Follower> = [null, []];
const followers: Follower[] = [];

/** Runs `follower` now, and each time someone turns out to be signed in, or signs out. */
export function followVisitor(follower: Follower) {
  followers.push(follower);
  follower(...now);
}

function tell(...next: Parameters<Follower>) {
  now = next;
  for (const follower of followers) follower(...now);
}

/** For when they've signed out, or the server says that their sign-in ran out. */
export function forgetVisitor() {
  try {
    localStorage.removeItem(SIGNED_IN);
  } catch {
    // Nothing was kept.
  }
  tell(null, []);
}

/** Says whether it worked, so that nobody walks away still signed in. */
export async function signOut() {
  const res = await fetch("/api/visitor", { method: "DELETE" }).catch(() => null);
  if (res?.ok) forgetVisitor();
  return res?.ok ?? false;
}

/** Private windows can refuse storage. Then a visitor is only recognized as they come back. */
function mayBeSignedIn() {
  const justNow = cameBack === "signed-in";
  try {
    if (justNow) localStorage.setItem(SIGNED_IN, "1");
    return localStorage.getItem(SIGNED_IN) !== null;
  } catch {
    return justNow;
  }
}

async function ask() {
  const res = await fetch("/api/visitor").catch(() => null);
  if (!res?.ok) return;
  const { visitor, wrote } = await res.json();
  if (visitor) tell(visitor, wrote);
  else forgetVisitor();
}

if (mayBeSignedIn()) ask();

/** Keeps what someone has written while they're away at Google. It ends with the tab. */
export function keepText(text: string) {
  try {
    sessionStorage.setItem(TEXT, JSON.stringify({ page: location.pathname, text }));
  } catch {
    // They'll have to write it again.
  }
}

export function restoreText(): string {
  try {
    const { page, text } = JSON.parse(sessionStorage.getItem(TEXT) ?? "{}");
    if (page !== location.pathname) return "";
    sessionStorage.removeItem(TEXT);
    return text;
  } catch {
    return "";
  }
}
