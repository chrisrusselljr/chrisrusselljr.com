/**
 * The security headers for pages made on request. Netlify only adds the ones in netlify.toml
 * to files, so keep the two lists the same.
 */
import { defineMiddleware } from "astro:middleware";

export const onRequest = defineMiddleware(async ({ url }, next) => {
  const response = await next();
  const { headers } = response;
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  if (url.pathname === "/") {
    headers.set(
      "Link",
      '</llms.txt>; rel="alternate"; type="text/markdown"; title="For AI agents"',
    );
  }
  if (url.pathname.startsWith("/studio/")) {
    headers.set("Content-Security-Policy", "frame-ancestors 'self'");
  }
  return response;
});
