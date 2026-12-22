import { defineConfig } from "astro/config";
import netlify from "@astrojs/netlify";
import sitemap from "@astrojs/sitemap";

// Pages are built ahead of time unless they set `prerender = false`. Those are the
// ones that show posts, so that publishing doesn't need a new build.
export default defineConfig({
  site: "https://www.chrisrusselljr.com",
  adapter: netlify(),
  integrations: [sitemap({ filter: (page) => !/\/(manage|studio|blog)\//.test(page) })],
});
