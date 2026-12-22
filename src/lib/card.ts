/** Draws the picture that shows when a post is shared: its title, my name and the site. */
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";
import { NAME } from "../config";
import inter from "../fonts/Inter.ttf?inline";
import newsreader from "../fonts/Newsreader-Title.ttf?inline";
import { curlQuotes } from "./text";

/** The size LinkedIn and others ask for. */
export const CARD = { width: 1200, height: 630 };

/** Satori can't read the site's own font files, so src/fonts has copies in a format it can. */
const bytes = (dataUrl: string) => Buffer.from(dataUrl.split(",")[1], "base64");
const fonts = [
  { name: "Newsreader", data: bytes(newsreader) },
  { name: "Inter", data: bytes(inter) },
];

type Style = Record<string, string | number>;
const box = (style: Style, children: unknown) => ({
  type: "div",
  props: { style: { display: "flex", ...style }, children },
});

export async function drawCard(title: string) {
  const long = title.length > 60;
  const card = box(
    {
      flexDirection: "column",
      justifyContent: "space-between",
      boxSizing: "border-box",
      width: "100%",
      height: "100%",
      padding: "84px 88px 132px", // X puts the title along the bottom
      background: "#fbfbfa",
      color: "#1a1c1e",
    },
    [
      box(
        {
          maxWidth: 1000,
          fontFamily: "Newsreader",
          fontSize: long ? 68 : 92,
          lineHeight: 1.08,
          letterSpacing: "-0.025em",
          textWrap: "balance",
        },
        curlQuotes(title),
      ),
      box({ justifyContent: "space-between", fontFamily: "Inter", fontSize: 30 }, [
        box({}, NAME),
        box({ color: "#66696d" }, "chrisrusselljr.com"),
      ]),
    ],
  );
  const svg = await satori(card as Parameters<typeof satori>[0], { ...CARD, fonts });
  return new Resvg(svg).render().asPng();
}
