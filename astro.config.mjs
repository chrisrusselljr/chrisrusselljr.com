import { defineConfig } from "astro/config";
import netlify from "@astrojs/netlify";
import sitemap from "@astrojs/sitemap";

// Pages are built ahead of time unless they set `prerender = false`. Those are the
// ones that show posts, so that publishing doesn't need a new build.
export default defineConfig({
  site: "https://www.chrisrusselljr.com",
  // Also runs the functions and a local copy of Netlify Blobs in `npm run dev`. Edge functions stay
  // off there: they only answer AI agents, and need Deno to be downloaded first.
  adapter: netlify({
    devFeatures: { edgeFunctions: false, environmentVariables: false, images: true },
  }),
  devToolbar: { enabled: false },
  integrations: [sitemap({ filter: (page) => !/\/(studio|blog)\//.test(page) })],
});
