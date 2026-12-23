import type { APIRoute } from "astro";

export const GET: APIRoute = ({ site }) =>
  new Response(`# be nice robot!!

User-agent: *
Disallow:

Sitemap: ${new URL("/sitemap-index.xml", site)}
Sitemap: ${new URL("/blog/sitemap.xml", site)}
`);
