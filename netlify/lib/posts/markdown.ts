/** Turns a post's Markdown into safe HTML. Previews and published posts both use this. */
import type { Element, Root } from "hast";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remarkSmartypants from "remark-smartypants";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { imageSize } from "./images.ts";

// Raw HTML is dropped by remark-rehype. Sanitizing also removes links like javascript:,
// and has to run before the steps below, which only add markup of our own.
const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkSmartypants)
  .use(remarkRehype)
  // Footnote ids already have a safe prefix. Adding another would break their links.
  .use(rehypeSanitize, { ...defaultSchema, clobberPrefix: "" })
  .use(rehypeSlug)
  .use(rehypeHighlight)
  .use(scrollableCode)
  .use(figures)
  .use(rehypeStringify);

export async function renderMarkdown(markdown: string) {
  return String(await processor.process(markdown));
}

/** Lets people scroll wide code with the keyboard. */
function scrollableCode() {
  return (tree: Root) => {
    visit(tree, { tagName: "pre" }, (node: Element) => {
      node.properties.tabIndex = 0;
    });
  };
}

/** Gives images their size, and turns one with a caption into a figure. */
function figures() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      const [image, ...others] = node.children.filter(
        (child) => child.type !== "text" || child.value.trim(),
      );
      if (node.tagName !== "p" || others.length) return;
      if (image?.type !== "element" || image.tagName !== "img") return;

      const { title: caption, ...properties } = image.properties;
      image.properties = {
        ...properties,
        ...imageSize(String(properties.src)),
        loading: "lazy",
        decoding: "async",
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
