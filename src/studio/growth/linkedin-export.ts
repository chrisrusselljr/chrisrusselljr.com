/**
 * Reads the file that LinkedIn gives me under Analytics, Export. LinkedIn moves things around in it now
 * and then, so this looks for headings by their words, not their place, and skips what it can't find.
 */
import type { Entry, Share } from "../../../netlify/lib/growth/growth.ts";
import { readSpreadsheet } from "./spreadsheet.ts";

type NewShare = Pick<Share, "url" | "day" | "results">;

export interface LinkedInExport {
  entries: Entry[];
  shares: NewShare[];
}

export async function readLinkedInExport(file: Blob): Promise<LinkedInExport> {
  const sheets = [...(await readSpreadsheet(file))];
  const find = (name: RegExp) => sheets.find(([title]) => name.test(title))?.[1] ?? [];
  const engagement = find(/^engagement/i);
  const followers = find(/^followers/i);
  const top = find(/^top posts/i);
  const readDay = dayReader([...engagement, ...followers].flat(), top.flat());

  const days = new Map<string, Entry>();
  const entryFor = (day: string) => {
    const entry = days.get(day) ?? { network: "linkedin", day };
    days.set(day, entry);
    return entry;
  };
  type What = "impressions" | "engagements" | "newFollowers";
  const readColumn = (rows: string[][], heading: RegExp, what: What) => {
    const { row, column } = locate(rows, heading);
    const date = rows[row]?.findIndex((cell) => /^date$/i.test(cell)) ?? -1;
    if (column < 0 || date < 0) return;
    for (const cells of rows.slice(row + 1)) {
      const day = readDay(cells[date]);
      const count = readCount(cells[column]);
      if (day && count !== null) entryFor(day)[what] = count;
    }
  };
  readColumn(engagement, /^impressions$/i, "impressions");
  readColumn(engagement, /^engagements$/i, "engagements");
  readColumn(followers, /^new followers$/i, "newFollowers");

  // "Total followers on 12/20/2026:" with the number beside it
  for (const cells of followers) {
    const at = cells.findIndex((cell) => /^total followers on /i.test(cell));
    if (at < 0) continue;
    const day = readDay(cells[at].replace(/^total followers on /i, "").replace(/:$/, ""));
    const count = readCount(cells.slice(at + 1).find(Boolean));
    if (day && count !== null) entryFor(day).followers = count;
  }

  const found = { entries: [...days.values()], shares: readTopPosts(top, readDay) };
  if (!found.entries.length && !found.shares.length) {
    throw new Error("I couldn’t find any numbers in that file. Is it LinkedIn’s analytics export?");
  }
  return found;
}

/** Two tables side by side: the top posts by engagements, and by impressions. */
function readTopPosts(rows: string[][], readDay: (cell?: string) => string | null) {
  const { row } = locate(rows, /url$/i);
  const shares = new Map<string, NewShare>();
  rows[row]?.forEach((heading, column) => {
    if (!/url$/i.test(heading)) return;
    const [dateHeading = "", what = ""] = rows[row].slice(column + 1);
    const kind = (["impressions", "engagements"] as const).find(
      (name) => name === what.toLowerCase(),
    );
    if (!/date/i.test(dateHeading) || !kind) return;
    for (const cells of rows.slice(row + 1)) {
      const url = cells[column];
      const day = readDay(cells[column + 1]);
      const count = readCount(cells[column + 2]);
      if (!url?.startsWith("https://") || !day || count === null) continue;
      const share = shares.get(url) ?? { url, day, results: {} };
      share.results[kind] = count;
      shares.set(url, share);
    }
  });
  return [...shares.values()];
}

function locate(rows: string[][], heading: RegExp) {
  const row = rows.findIndex((cells) => cells.some((cell) => heading.test(cell)));
  return { row, column: rows[row]?.findIndex((cell) => heading.test(cell)) ?? -1 };
}

function readCount(cell = "") {
  const digits = cell.replace(/[,\s]/g, "");
  return /^\d+(\.0+)?$/.test(digits) ? Number.parseInt(digits, 10) : null;
}

/**
 * Dates are like 12/22/2026, but some countries put the day first. If any first number is over 12, it's
 * a day. If that doesn't settle it, the right way is the one that puts the counted days next to each
 * other. They can also be a count of days since 1900, which is how spreadsheets save them.
 */
function dayReader(counted: string[], others: string[]) {
  const split = (cell: string) => cell.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const dates = counted.flatMap((cell) => {
    const parts = split(cell);
    return parts ? [parts.slice(1).map(Number)] : [];
  });
  const spread = (time: (parts: number[]) => number) => {
    const times = dates.map(time);
    return Math.max(...times) - Math.min(...times);
  };
  const isDayFirst =
    [...counted, ...others].some((cell) => Number(split(cell)?.[1]) > 12) ||
    (dates.every(([, second]) => second <= 12) &&
      spread(([day, month, year]) => Date.UTC(year, month - 1, day)) <
        spread(([month, day, year]) => Date.UTC(year, month - 1, day)));
  return (cell = "") => {
    if (/^\d{4}-\d\d-\d\d/.test(cell)) return cell.slice(0, 10);
    if (/^\d{5}(\.\d+)?$/.test(cell)) {
      return new Date((Math.floor(Number(cell)) - 25_569) * 86_400_000).toISOString().slice(0, 10);
    }
    const parts = split(cell);
    if (!parts) return null;
    const [, first, second, year] = parts;
    const [month, day] = isDayFirst ? [second, first] : [first, second];
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  };
}
