/** Small touches to a post's text. The page and the studio's preview of it both use these. */
const WORDS_A_MINUTE = 230;

export const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

export const readingTime = (text: string) =>
  `${Math.max(1, Math.round(countWords(text) / WORDS_A_MINUTE))} min read`;

/** Curls the quotes in a title or description. In the post itself, remark-smartypants does it. */
export const curlQuotes = (text: string) =>
  text
    .replace(/(^|[\s([])"/g, "$1\u201c")
    .replaceAll('"', "\u201d")
    .replace(/(^|[\s([\u201c])'(?!\d)/g, "$1\u2018")
    .replaceAll("'", "\u2019");

/** The end of a post's address, made from its title. */
export const slugify = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-|-$/g, "");

/** Facts about a page for search engines. "<" is escaped, so no title can close the script tag early. */
export const jsonLd = (facts: object) => JSON.stringify(facts).replaceAll("<", "\\u003c");
