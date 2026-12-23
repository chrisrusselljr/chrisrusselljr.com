/** Finds the pictures and videos in a post's Markdown. A video is written like a picture there. */
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { isVideoAddress } from "./images.ts";

interface Embedded {
  isVideo: boolean;
  /** Its address, as the post has it. */
  src: string;
  description: string;
  caption?: string;
  /** Where its Markdown starts and ends. */
  start: number;
  end: number;
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** In the order they appear. One that's only shown as an example, in code, isn't there. */
export function findEmbedded(markdown: string) {
  const found: Embedded[] = [];
  visit(parser.parse(markdown), "image", ({ url, alt, title, position }) => {
    found.push({
      isVideo: isVideoAddress(url),
      src: url,
      description: alt ?? "",
      caption: title ?? undefined,
      start: position!.start.offset!,
      end: position!.end.offset!,
    });
  });
  return found;
}

/**
 * The same Markdown for reading away from the site: full addresses, and a video as a link that says
 * what it is, because nothing else would show it as a picture.
 */
export function makePortable(markdown: string, origin: string) {
  let text = "";
  let done = 0;
  for (const { isVideo, src, start, end } of findEmbedded(markdown)) {
    const written = markdown.slice(start, end);
    // The address comes after the description, which could hold the same words.
    const at = written.indexOf(src, written.indexOf("]("));
    const full = URL.canParse(src, origin) ? new URL(src, origin).href : src;
    const linked = at < 0 ? written : written.slice(0, at) + full + written.slice(at + src.length);
    text += markdown.slice(done, start) + (isVideo ? linked.replace("![", "[Video: ") : linked);
    done = end;
  }
  return text + markdown.slice(done);
}
