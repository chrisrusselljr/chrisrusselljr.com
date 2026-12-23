/** Draws stand-ins for the pictures of me: a photo, the site's icons and the link preview. */
import { writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const GREEN = "#2f6b4f";
const FONTS = ["src/fonts/Newsreader-Title.ttf", "src/fonts/Inter.ttf"];

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const initialsOf = (name: string) => {
  const words = name
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word) && !/^(jr|sr)\b/i.test(word));
  return [words[0], words.length > 1 ? words.at(-1) : ""].map((word) => word?.[0] ?? "").join("");
};

function render(svg: string, width: number) {
  const font = { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "Inter" };
  return new Resvg(svg, { fitTo: { mode: "width", value: width }, font }).render().asPng();
}

/** Initials on green. `corner` rounds it, and `size` is the height of the letters. */
const badge = (initials: string, corner: number, size: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="${corner}" fill="${GREEN}"/><text x="50" y="${50 + size * 0.34}" fill="#fff" font-family="Newsreader 16pt, Georgia, serif" font-size="${size}" text-anchor="middle">${escape(initials)}</text></svg>\n`;

/** An .ico file is a short header in front of a PNG. */
function toIco(png: Buffer, size: number) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2); // an icon
  header.writeUInt16LE(1, 4); // with one picture
  header.writeUInt8(size, 6);
  header.writeUInt8(size, 7);
  header.writeUInt16LE(1, 10); // color planes
  header.writeUInt16LE(32, 12); // bits per pixel
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18); // where the picture starts
  return Buffer.concat([header, png]);
}

export function drawPictures(name: string, line: string) {
  const initials = initialsOf(name);
  const round = badge(initials, 22, 52);
  const square = badge(initials, 0, 52);
  writeFileSync("public/favicon.svg", round);
  writeFileSync("public/favicon.ico", toIco(render(round, 32), 32));
  writeFileSync("public/icon-192.png", render(round, 192));
  writeFileSync("public/icon-512.png", render(round, 512));
  writeFileSync("public/apple-touch-icon.png", render(square, 180));
  writeFileSync("public/icon-maskable-512.png", render(badge(initials, 0, 38), 512));
  writeFileSync("public/images/photo.png", render(badge(initials, 0, 44), 336));

  const card = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630">
    <rect width="1200" height="630" fill="#fbfbfa"/>
    <text x="88" y="320" fill="#1a1c1e" font-family="Newsreader 16pt" font-size="${name.length > 20 ? 76 : 104}">${escape(name)}</text>
    <text x="92" y="396" fill="#66696d" font-family="Inter" font-size="34">${escape(line)}</text>
  </svg>`;
  writeFileSync("public/images/share.png", render(card, 1200));
}
