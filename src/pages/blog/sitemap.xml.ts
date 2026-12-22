/** Lists every post for search engines. The rest of the site is in sitemap-index.xml. */
import type { APIContext } from "astro";
import { cachePage, listPosts } from "../../lib/posts";

export const prerender = false;

export async function GET({ site, locals }: APIContext) {
  const posts = await listPosts(locals.netlify.context);
  const pages = [
    { url: "/blog/", changed: posts[0]?.updatedAt ?? posts[0]?.publishedAt },
    ...posts.map(({ url, publishedAt, updatedAt }) => ({ url, changed: updatedAt ?? publishedAt })),
  ];
  // Addresses only ever contain letters, numbers and dashes, so nothing needs escaping.
  const entries = pages.map(
    ({ url, changed }) =>
      `<url><loc>${new URL(url, site)}</loc><lastmod>${changed?.toISOString()}</lastmod></url>`,
  );
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join("")}</urlset>`;

  const response = new Response(xml, { headers: { "Content-Type": "application/xml" } });
  cachePage(response.headers);
  return response;
}
