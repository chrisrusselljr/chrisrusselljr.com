/**
 * Decides whether a note can go straight onto the site.
 *
 * No word filter catches everything, so this aims for the obvious cases and
 * tells people what to change. Anything that slips through can be deleted.
 */
import { englishDataset, englishRecommendedTransformers, RegExpMatcher } from "obscenity";

const english = englishDataset.build();
const profanity = new RegExpMatcher({
  ...english,
  ...englishRecommendedTransformers,
  // Ordinary words and names that the filter would otherwise mistake for swearing.
  whitelistedTerms: [...(english.whitelistedTerms ?? []), "fukuda", "matsushita", "shiitake"],
});

// Nearly all guestbook spam is there to plant a link. This also catches email addresses.
const LINK =
  /https?:|www\.|[\w-]\.(?:com|net|org|info|biz|io|co|me|ai|app|dev|ru|cn|xyz|top|shop|site|online|store|club|link)\b/i;

/** Returns what's wrong with the text, or null if it's fine to post. */
export function findProblem(text: string): string | null {
  if (LINK.test(text))
    return "Links and email addresses aren't allowed here. Please take them out.";
  if (hasProfanity(text)) return "Let's keep it friendly. Please reword your note and try again.";
  return null;
}

function hasProfanity(text: string) {
  const visible = text.replace(/\p{Cf}/gu, "");
  // Joins letters that were spaced out to dodge the filter, like "h e l l o".
  const joined = visible.replace(/(?<!\p{L})\p{L}(?:[\s._*-]+\p{L}(?!\p{L})){2,}/gu, (letters) =>
    letters.replace(/[\s._*-]+/g, ""),
  );
  return profanity.hasMatch(visible) || profanity.hasMatch(joined);
}

/** Trims text and removes characters that could garble the page around it. */
export function tidy(value: unknown) {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/(?!\n)\p{Cc}/gu, "") // control characters
    .replace(/(?!\u200D)\p{Cf}/gu, "") // invisible and text-direction characters, except in emoji
    .replace(/(\p{M}{2})\p{M}+/gu, "$1") // towers of stacked accents
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Whether text has someone's name in it, however it's spaced or punctuated. */
export function usesName(text: string, name: string) {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const pattern = words.join("[^\\p{L}\\p{N}]*");
  // A short name can sit inside someone else's, like Ann Lee in Joann Leeds, so it has to stand alone.
  const isShort = words.join("").length < 10;
  const whole = `(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`;
  return words.length > 0 && new RegExp(isShort ? whole : pattern, "iu").test(text);
}
