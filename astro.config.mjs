import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import netlify from "@netlify/vite-plugin";

export default defineConfig({
  site: "https://www.chrisrusselljr.com",
  // Runs the functions and a local copy of Netlify Blobs in `npm run dev`.
  vite: { plugins: [netlify({ edgeFunctions: { enabled: false } })] },
  devToolbar: { enabled: false },
  integrations: [sitemap({ filter: (page) => !page.includes("/manage") })],
});
