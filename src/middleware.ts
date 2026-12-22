/**
 * What Netlify does for files and not for pages made on demand: one address per page, ending in
 * a slash, and the headers from netlify.toml. Without the redirect, search engines would find
 * /blog as a second copy of /blog/.
 */
import { defineMiddleware } from "astro:middleware";

export const onRequest = defineMiddleware(async ({ isPrerendered, url, redirect }, next) => {
  if (isPrerendered) return next();

  const isFile = /\.\w+$/.test(url.pathname);
  if (!isFile && !url.pathname.endsWith("/")) return redirect(`${url.pathname}/${url.search}`, 301);

  const response = await next();
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", "SAMEORIGIN");
  return response;
});
