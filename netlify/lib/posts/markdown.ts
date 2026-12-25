/** Turns a post's Markdown into safe HTML. Previews and published posts both use this. */
import type { Element, Root } from "hast";
import { visit } from "unist-util-visit";
import { imageSize, isVideoAddress, posterOf } from "./images.ts";

/** Imported when first needed, because these are hundreds of files, and most requests render nothing. */
async function makeProcessor() {
  const [
    { unified },
    { default: remarkParse },
    { default: remarkGfm },
    { default: remarkSmartypants },
    { default: remarkRehype },
    { default: rehypeSanitize, defaultSchema },
    { default: rehypeSlug },
    { default: rehypeHighlight },
    { default: rehypeStringify },
  ] = await Promise.all([
    import("unified"),
    import("remark-parse"),
    import("remark-gfm"),
    import("remark-smartypants"),
    import("remark-rehype"),
    import("rehype-sanitize"),
    import("rehype-slug"),
    import("rehype-highlight"),
    import("rehype-stringify"),
  ]);
  // Raw HTML is dropped by remark-rehype. Sanitizing also removes links like javascript:,
  // and has to run before the steps below, which only add markup of our own.
  return (
    unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkSmartypants)
      .use(remarkRehype)
      // Footnote ids already have a safe prefix. Adding another would break their links.
      .use(rehypeSanitize, { ...defaultSchema, clobberPrefix: "" })
      .use(rehypeSlug)
      .use(rehypeHighlight)
      .use(scrollableCode)
      .use(videos)
      .use(figures)
      .use(rehypeStringify)
  );
}
let made: ReturnType<typeof makeProcessor> | undefined;
const getProcessor = () => (made ??= makeProcessor());

export async function renderMarkdown(markdown: string) {
  return String(await (await getProcessor()).process(markdown));
}

/** The text's parts, such as its links, before any of it is HTML. */
export const parseMarkdown = async (markdown: string) => (await getProcessor()).parse(markdown);

/** The same HTML, with each paragraph, heading, picture or list by itself. */
export async function renderBlocks(markdown: string) {
  const processor = await getProcessor();
  const { children } = await processor.run(processor.parse(markdown));
  return children
    .filter((node) => node.type === "element")
    .map((node) => processor.stringify({ type: "root", children: [node] }));
}

/** Lets people scroll wide code with the keyboard. */
function scrollableCode() {
  return (tree: Root) => {
    visit(tree, { tagName: "pre" }, (node: Element) => {
      node.properties.tabIndex = 0;
    });
  };
}

/**
 * Turns an image that's really one of this site's videos into a player. It never starts by itself
 * here. src/scripts/videos.ts starts it, unless the reader has asked for less motion.
 */
function videos() {
  return (tree: Root) => {
    visit(tree, { tagName: "img" }, (node: Element) => {
      const src = String(node.properties.src);
      if (!isVideoAddress(src)) return;
      const { title, alt } = node.properties;
      node.tagName = "video";
      node.properties = {
        src,
        title,
        poster: posterOf(src),
        ariaLabel: alt || "Video",
        controls: true,
        muted: true,
        playsInline: true,
        preload: "none",
      };
    });
  };
}

/** Gives images and videos their size, and turns one with a caption into a figure. */
function figures() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      const [image, ...others] = node.children.filter(
        (child) => child.type !== "text" || child.value.trim(),
      );
      if (node.tagName !== "p" || others.length) return;
      if (image?.type !== "element" || !["img", "video"].includes(image.tagName)) return;

      const { title: caption, ...properties } = image.properties;
      image.properties = {
        ...properties,
        ...imageSize(String(properties.src)),
        ...(image.tagName === "img" && { loading: "lazy", decoding: "async" }),
      };
      node.tagName = "figure";
      node.children = [image];
      if (caption) {
        node.children.push({
          type: "element",
          tagName: "figcaption",
          properties: {},
          children: [{ type: "text", value: String(caption) }],
        });
      }
    });
  };
}
