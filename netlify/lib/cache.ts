/**
 * Lets Netlify answer from its cache, so a crowd or a flood rarely reaches a function.
 *
 * Changing something clears its tag. The five minutes are only a fallback for when that fails.
 */
import { purgeCache } from "@netlify/cache";

export function cacheAs(tag: string, headers: Headers) {
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  headers.set("Netlify-CDN-Cache-Control", "public, durable, max-age=300");
  // One copy per address, whatever follows the "?". Otherwise ?1, ?2, ?3 would each miss the cache.
  headers.set("Netlify-Vary", "query=none");
  headers.set("Netlify-Cache-Tag", tag);
}

export async function refreshCache(tag: string) {
  try {
    await purgeCache({ tags: [tag] });
  } catch (error) {
    console.warn(`Couldn't clear "${tag}" from the cache:`, (error as Error).message);
  }
}
