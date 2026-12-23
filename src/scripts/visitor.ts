/**
 * Who's signed in with Google, for every part of a page that shows it. The sign-in itself is in a
 * cookie that scripts can't read. A second cookie says that there is one, so that everyone else's visits
 * don't have to ask the server. The server sets it, because Safari soon deletes what scripts save.
 */
const SIGNED_IN = "__Host-signed-in";
/** Where sign-ins from before that cookie are noted. They end after 30 days, so this can go then. */
const SIGNED_IN_BEFORE = "visitor";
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
  document.cookie = `${SIGNED_IN}=; Path=/; Max-Age=0; Secure`;
  try {
    localStorage.removeItem(SIGNED_IN_BEFORE);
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

function mayBeSignedIn() {
  if (cameBack === "signed-in" || document.cookie.includes(`${SIGNED_IN}=`)) return true;
  try {
    return localStorage.getItem(SIGNED_IN_BEFORE) !== null;
  } catch {
    return false; // private windows can refuse storage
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
