/**
 * What a request says about whoever sent it, without asking their device for anything. The place is
 * Netlify's guess from the network address, which isn't kept. The rest comes from the browser's own
 * description of itself, cut down to a few broad words.
 */
import type { Context } from "@netlify/functions";

export interface Visitor {
  /** Like "California, United States". */
  place?: string;
  device: "Computer" | "Phone" | "Tablet";
  browser: string;
  system: string;
}

// The order matters, because most browsers also claim to be the ones further down.
const BROWSERS: [pattern: RegExp, name: string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/SamsungBrowser/, "Samsung Internet"],
  [/LinkedInApp/, "LinkedIn app"],
  [/FBAN|FBAV|Instagram/, "Facebook or Instagram app"],
  [/Firefox|FxiOS/, "Firefox"],
  [/Chrome|CriOS/, "Chrome"],
  [/Safari/, "Safari"],
];
const SYSTEMS: [pattern: RegExp, name: string][] = [
  [/iPhone|iPad|iPod/, "iOS"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

const nameFrom = (list: [RegExp, string][], text: string) =>
  list.find(([pattern]) => pattern.test(text))?.[1] ?? "Other";

/** An iPad says it's a Mac, so it counts as a computer. */
export function describeVisitor(request: Request, context: Pick<Context, "geo">): Visitor {
  const agent = request.headers.get("user-agent") ?? "";
  const isTablet = /iPad|Tablet|Android(?!.*Mobile)/.test(agent);
  const isPhone = /Mobi|iPhone|iPod/.test(agent);
  return {
    place: placeOf(context),
    device: isTablet ? "Tablet" : isPhone ? "Phone" : "Computer",
    browser: nameFrom(BROWSERS, agent),
    system: nameFrom(SYSTEMS, agent),
  };
}

/** For AI agents. One that runs on someone's own computer would give away more about them. */
export const countryOf = ({ geo }: Pick<Context, "geo">) => geo?.country?.name;

function placeOf({ geo }: Pick<Context, "geo">) {
  return [geo?.subdivision?.name, geo?.country?.name].filter(Boolean).join(", ") || undefined;
}
