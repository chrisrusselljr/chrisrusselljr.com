import type { APIContext } from "astro";
import rss from "@astrojs/rss";
import { NAME } from "../config";
import { cachePage, listPosts } from "../lib/posts";

export const prerender = false;

export async function GET({ site, locals }: APIContext) {
  const posts = await listPosts(locals.netlify.context);
  const response = await rss({
    title: NAME,
    description: "Notes on work, teams and building software.",
    site: site!,
    items: posts.map(({ title, description, url, firstUrl, publishedAt }) => ({
      title,
      description,
      link: url,
      pubDate: publishedAt,
      // Feed readers know a post by its guid, so one that moved keeps the guid it had.
      ...(firstUrl && {
        customData: `<guid isPermaLink="true">${new URL(firstUrl, site)}</guid>`,
      }),
    })),
  });
  cachePage(response.headers);
  return response;
}
