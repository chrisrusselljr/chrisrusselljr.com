import rss, { pagesGlobToRssItems } from "@astrojs/rss";
import { NAME } from "../config";

export const GET = async ({ site }) =>
  rss({
    title: NAME,
    description: "Posts by Chris Russell Jr.",
    site,
    items: await pagesGlobToRssItems(import.meta.glob("./blog/*.md")),
  });
