/**
 * What Netlify does for files and not for pages made on demand: one address per page, ending in
 * a slash, and the headers from netlify.toml, so keep the two lists the same. Without the
 * redirect, search engines would find /blog as a second copy of /blog/.
 */
import { defineMiddleware } from "astro:middleware";

export const onRequest = defineMiddleware(async ({ isPrerendered, url, redirect }, next) => {
  if (isPrerendered) return next();

  const isFile = /\.\w+$/.test(url.pathname);
  if (!isFile && !url.pathname.endsWith("/")) {
    // Two slashes at the start would send people to another site.
    const path = url.pathname.replace(/^\/+/, "/");
    return redirect(`${path}/${url.search}`, 301);
  }

  const response = await next();
  const { headers } = response;
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  if (url.pathname.startsWith("/studio/")) {
    headers.set("Content-Security-Policy", "frame-ancestors 'self'");
  }
  return response;
});
