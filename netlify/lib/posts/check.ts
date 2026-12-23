/** The parts of a post a writer can change, and what to check before publishing. */
import { z } from "zod";
import { OWNER } from "../../../src/config.ts";
import { FILE_POSTS } from "../../../src/file-posts.ts";
import { imageAltsIn } from "./images.ts";

export const Fields = z.object({
  title: z.string().trim().max(150).describe("The headline."),
  slug: z
    .string()
    .max(80)
    .regex(/^([a-z0-9]+(-[a-z0-9]+)*)?$/, "Use lowercase letters, numbers and single dashes.")
    .describe(
      "The end of the post's address, like my-first-post. " +
        "If it changes after the post is published, publishing again moves the post, and the old " +
        "address leads to the new one for good.",
    ),
  description: z
    .string()
    .trim()
    .max(300)
    .describe("One or two sentences for search results and link previews."),
  body: z
    .string()
    .max(200_000)
    .describe(
      "The post in Markdown, with everything the studio's editor can do: ## headings and ### small " +
        "headings, **bold**, *italic*, ~~struck out~~, `code`, [links](https://…), - bulleted and " +
        "1. numbered lists (indent to nest them), > quotes, --- dividers, | tables | with a header " +
        "row, and fenced code blocks, which are colored if you name the language, like ```ts. Put " +
        'an image on a line of its own: ![what it shows](/media/….webp "Caption"). add_image makes ' +
        "that line for you, and add_video does the same for a short video. No raw HTML, footnotes or task lists.",
    ),
});
export type Fields = z.infer<typeof Fields>;

/** A private message that travels with a draft, from Claude to me. */
export const Note = z
  .string()
  .trim()
  .max(1000)
  .describe(
    `A short private note shown to ${OWNER} above the draft, never published. Say what to check, ` +
      "what you weren't sure of, and where a picture or a personal detail would help.",
  );

/** What stops a post from being published. */
export function findBlockers(post: Fields) {
  const problems: string[] = [];
  if (!post.title) problems.push("Add a title.");
  if (!post.slug) problems.push("Add an address.");
  if (!post.description) problems.push("Add a description.");
  if (!post.body.trim()) problems.push("Write something first.");
  if (Object.hasOwn(FILE_POSTS, post.slug)) problems.push("Another post already has that address.");
  return problems;
}

/** What would make a post easier to find or read. These never stop publishing. */
export function findSuggestions(post: Fields) {
  const tips: string[] = [];
  if (post.title.length > 60) tips.push("Search results may cut off a title over 60 characters.");
  if (post.description && post.description.length < 50)
    tips.push("A longer description says more in search results. Aim for 50 to 160 characters.");
  if (post.description.length > 160)
    tips.push("Search results may cut off a description over 160 characters.");
  if (/^# /m.test(post.body))
    tips.push("The title is already the main heading. Start headings in the post at ##.");
  if (imageAltsIn(post.body).some((alt) => !alt))
    tips.push("Describe each image and video, for people who can’t see it and for image search.");
  if (/!\[[^\]]*\]\(\s*<?(https?:)?\/\//i.test(post.body))
    tips.push("An image on another site can vanish. Copy it to this one, so that it lasts.");
  return tips;
}
