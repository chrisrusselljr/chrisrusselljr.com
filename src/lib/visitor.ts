/**
 * Helps the form remember a visitor who signed in with Google. The sign-in itself is in a cookie
 * that scripts can't read. All that's kept here is that there might be one, so that everyone else's
 * visits don't have to ask the server.
 */
const SIGNED_IN = "visitor";
const TEXT = "unsent";

/** Private windows can refuse storage. Then a visitor is only recognized as they come back. */
export function hasSignedIn(justNow: boolean) {
  try {
    if (justNow) localStorage.setItem(SIGNED_IN, "1");
    return localStorage.getItem(SIGNED_IN) !== null;
  } catch {
    return justNow;
  }
}

export function forgetSignIn() {
  try {
    localStorage.removeItem(SIGNED_IN);
  } catch {
    // Nothing was kept.
  }
}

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
