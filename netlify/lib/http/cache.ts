/**
 * Lets Netlify answer from its cache, so a crowd or a flood rarely reaches a function.
 *
 * Changing something clears its tag. The five minutes are only a fallback for when that fails. For a
 * day after them, Netlify still answers from the cache and gets the newest behind it, so that the first
 * visitor in a while doesn't wait for a function to start.
 */
import { purgeCache } from "@netlify/cache";

/** `parameter` is the only part of what follows the "?" that changes the answer, if any does. */
export function cacheAs(tag: string, headers: Headers, parameter = "none") {
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  headers.set(
    "Netlify-CDN-Cache-Control",
    "public, durable, max-age=300, stale-while-revalidate=86400",
  );
  // The rest is ignored. Otherwise ?1, ?2, ?3 would each miss the cache.
  headers.set("Netlify-Vary", `query=${parameter}`);
  headers.set("Netlify-Cache-Tag", tag);
}

export async function refreshCache(tag: string) {
  try {
    await purgeCache({ tags: [tag] });
  } catch (error) {
    console.warn(`Couldn't clear "${tag}" from the cache:`, (error as Error).message);
  }
}
