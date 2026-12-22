/** What a phone needs to add the site to its home screen. */
import type { APIRoute } from "astro";
import { ALSO_KNOWN_AS, NAME } from "../config";

const icon = (size: number, name = `icon-${size}`) => ({
  src: `/${name}.png`,
  sizes: `${size}x${size}`,
  type: "image/png",
});

export const GET: APIRoute = () =>
  Response.json({
    name: NAME,
    short_name: ALSO_KNOWN_AS,
    start_url: "/",
    display: "browser",
    background_color: "#fbfbfa",
    theme_color: "#fbfbfa",
    icons: [icon(192), icon(512), { ...icon(512, "icon-maskable-512"), purpose: "maskable" }],
  });
