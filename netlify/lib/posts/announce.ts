/**
 * Tells search engines that a post is new or has changed, so that they don't have to find out. My own
 * visit counter hears about new ones, to show them on its chart. Publishing also empties the cache, so
 * this fills it again before the first reader comes.
 *
 * IndexNow (https://www.indexnow.org) passes an address on to Bing and others. Google doesn't take part,
 * so it's sent the sitemap again instead. Its Indexing API is only for job posts and live videos.
 */
import type { Context } from "@netlify/functions";
import { HOST, INDEXNOW_KEY, SITE } from "../../../src/config.ts";
import { resubmitSitemap } from "../growth/search.ts";
import { keepReady } from "../http/keep-ready.ts";
import { markPost } from "../stats/footfall.ts";
import { isLive } from "../storage/store.ts";
import type { Post } from "./posts.ts";

const TIMEOUT = 10_000;

/** Runs after the answer has gone out, and a failure only shows in the log: the post is already up. */
export function announce(context: Context, { title, live }: Post) {
  if (!live || !isLive(context)) return; // a preview's posts aren't on the site
  context.waitUntil(
    Promise.all([
      attempt("IndexNow", () => tellIndexNow(`${SITE}/blog/${live.slug}/`)),
      attempt("Google", () => resubmitSitemap(context)),
      live.at === live.firstAt && attempt("Footfall", () => markPost(context, title, live.firstAt)),
      keepReady(SITE).catch((error: Error) => console.error(error.message)),
    ]),
  );
}

/** `tell` gives false when there's nobody to tell. */
async function attempt(who: string, tell: () => Promise<boolean>) {
  try {
    if (await tell()) console.log(`Told ${who} about a post.`);
  } catch (error) {
    console.error(`Couldn't tell ${who} about a post:`, (error as Error).message);
  }
}

/** The key only proves that this site sent it, by also being at /indexnow.txt. It isn't a secret. */
async function tellIndexNow(url: string) {
  const response = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: HOST,
      key: INDEXNOW_KEY,
      keyLocation: `${SITE}/indexnow.txt`,
      urlList: [url],
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) throw new Error(`it answered ${response.status}`);
  return true;
}
