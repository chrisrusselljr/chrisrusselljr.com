/**
 * Starts a function on the server that someone is about to need. Netlify stops one that nobody has used
 * for a while and takes about a second to start it again, which can pass while they're still typing.
 */
const STARTED = new Set<string>();

/** Everything a visitor can send, and signing in (netlify/functions/submit.mts). */
export const FORMS = "/api/message";
/** All of the studio's pages (netlify/functions/studio.mts). */
export const STUDIO = "/api/studio/account";

/** Once for each page, because FORMS has a strict limit. Without it, they only wait as before. */
export function startEarly(path: typeof FORMS | typeof STUDIO) {
  if (STARTED.has(path)) return;
  STARTED.add(path);
  fetch(path, { cache: "no-store" })
    .then((response) => response.text()) // a request stays open until its answer is read
    .catch(() => {});
}
