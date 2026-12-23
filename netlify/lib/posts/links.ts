/** Finds links in a post that lead nowhere, before readers do. */
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { isImageName, isVideoName } from "./images.ts";
import { renderMarkdown } from "./markdown.ts";
import type { openBlobs } from "./posts.ts";
import { PostError } from "./posts.ts";
import { openPublic } from "../http/public-web.ts";

/** Netlify stops a function after a minute, so this ends well before. */
const PATIENCE = 8_000;
const AT_ONCE = 10;
const MOST = 50;

/** Fine, broken, or a site that wouldn't say. Many turn away anything that isn't a browser. */
type Result = { link: string; state: "fine" | "broken" | "unsure"; why?: string };

export interface LinkReport {
  checked: number;
  broken: { link: string; why?: string }[];
  /** Worth opening by hand. */
  unsure: { link: string; why?: string }[];
  /** Links past the most that one check covers. */
  notChecked: string[];
}

/** Every address that a post links to or shows, once each. */
export function linksIn(markdown: string) {
  const links = new Set<string>();
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown);
  visit(tree, ["link", "image", "definition"], (node) => {
    if ("url" in node && !/^(mailto|tel):/i.test(node.url)) links.add(node.url);
  });
  return [...links];
}

export async function checkLinks(
  body: string,
  origin: string,
  blobs: ReturnType<typeof openBlobs>,
): Promise<LinkReport> {
  const html = await renderMarkdown(body);
  const links = linksIn(body);
  const waiting = links.slice(0, MOST);
  const results: Result[] = [];

  async function check(link: string): Promise<Omit<Result, "link">> {
    if (link.startsWith("#")) {
      const isThere = html.includes(` id="${decodeURI(link.slice(1))}"`);
      return isThere ? { state: "fine" } : broken("No heading in this post has that name.");
    }
    const url = URL.parse(link, `${origin}/`);
    if (!url) return broken("That isn't a web address.");
    if (url.origin !== origin) return checkOutside(url);
    const [, folder, name] = url.pathname.split("/");
    if (folder === "media") {
      // A draft's pictures are private, so asking the site for one wouldn't find it.
      const isName = isImageName(name) || isVideoName(name);
      const isThere = isName && (await blobs.getMetadata(`images/${name}`));
      return isThere ? { state: "fine" } : broken("There's no picture or video at that address.");
    }
    return checkHere(url);
  }

  async function work() {
    for (let link = waiting.shift(); link !== undefined; link = waiting.shift()) {
      const result = await check(link).catch((error) => {
        if (error instanceof URIError) return broken("That isn't a web address.");
        console.error("Couldn't check a link:", error);
        return unsure("This couldn't be checked.");
      });
      results.push({ link, ...result });
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work));

  const only = (state: Result["state"]) =>
    results.filter((result) => result.state === state).map(({ link, why }) => ({ link, why }));
  return {
    checked: results.length,
    broken: only("broken"),
    unsure: only("unsure"),
    notChecked: links.slice(MOST),
  };
}

const broken = (why: string) => ({ state: "broken" as const, why });
const unsure = (why: string) => ({ state: "unsure" as const, why });

/** A page on this site. Redirects are followed by hand, so they can't lead anywhere else. */
async function checkHere(url: URL) {
  const signal = AbortSignal.timeout(PATIENCE);
  let next = url;
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetch(next, { redirect: "manual", signal }).catch(() => null);
    if (!response) return unsure("This site took too long to answer.");
    void response.body?.cancel();
    const location = response.headers.get("location");
    if (response.status >= 400) return broken("There's no page at that address on this site yet.");
    const to = location && URL.parse(location, next);
    if (!to) return { state: "fine" as const };
    if (to.origin !== url.origin) return checkOutside(to);
    next = to;
  }
  return broken("That address redirects too many times.");
}

async function checkOutside(url: URL) {
  if (url.port) return unsure("This check doesn't open addresses with a port.");
  const signal = AbortSignal.timeout(PATIENCE);
  try {
    const response = await openPublic(url.href, { accept: "*/*", signal, allowHttp: true });
    response.destroy();
    const { statusCode = 0 } = response;
    if (statusCode === 404 || statusCode === 410) return broken("There's no page there.");
    if (statusCode >= 400) return unsure(`The site answered with ${statusCode}.`);
    return { state: "fine" as const };
  } catch (error) {
    if (signal.aborted) return unsure("The site took too long to answer.");
    return broken(error instanceof PostError ? error.message : "That address couldn't be reached.");
  }
}
