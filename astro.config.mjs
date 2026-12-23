import { defineConfig } from "astro/config";
import netlify from "@astrojs/netlify";
import sitemap from "@astrojs/sitemap";
import { SITE } from "./src/config.ts";
import { lastChanged } from "./src/lib/last-changed.ts";
import { PROJECTS } from "./src/projects.ts";

// Pages are built ahead of time unless they set `prerender = false`. Those are the
// ones that show posts, so that publishing doesn't need a new build.
export default defineConfig({
  site: SITE,
  // Also runs the functions and a local copy of Netlify Blobs in `npm run dev`. Edge functions stay
  // off there: they only answer AI agents, and need Deno to be downloaded first.
  adapter: netlify({
    devFeatures: { edgeFunctions: false, environmentVariables: false, images: true },
  }),
  devToolbar: { enabled: false },
  // The local server throws an error when a page sends its last count while closing, and Vite would
  // cover the next page with it. Errors still show in the terminal.
  vite: { server: { hmr: { overlay: false } } },
  // Code in posts gets its colors from src/styles/prose.css, so that they suit light and dark.
  markdown: { shikiConfig: { theme: "css-variables" } },
  integrations: [
    sitemap({
      filter: (page) => !/\/(studio|blog)\//.test(page),
      serialize: (page) => ({ ...page, lastmod: lastChanged(new URL(page.url).pathname) }),
      // Made on demand, so the build doesn't know them.
      customPages: PROJECTS.map(({ slug }) => `${SITE}/projects/${slug}/`),
    }),
  ],
});
