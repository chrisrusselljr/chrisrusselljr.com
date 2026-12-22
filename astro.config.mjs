import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  site: "https://www.chrisrusselljr.com",
  integrations: [sitemap({ filter: (page) => !page.includes("/manage") })],
});
