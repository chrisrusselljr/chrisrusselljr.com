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
