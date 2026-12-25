/** How much of a post someone read. The browser and the server both ask, so that they agree. */

/** How many equal parts a post is measured in. */
export const PARTS = 10;
/** 450 words a minute, which is fast. Anyone quicker was skimming. */
const FASTEST_WORDS_PER_SECOND = 7.5;

export interface Reading {
  words: number;
  /** How many parts came into view. */
  reached: number;
  /** Seconds spent on each part. */
  seconds: number[];
}

/** Words only count if there was time to read them. */
export function wordsRead({ words, reached, seconds }: Reading) {
  const seen = (words * reached) / PARTS;
  const spent = seconds.reduce((sum, part) => sum + part, 0);
  return Math.round(Math.min(seen, spent * FASTEST_WORDS_PER_SECOND));
}

export const isFinished = (reading: Reading) => wordsRead(reading) >= reading.words * 0.9;
