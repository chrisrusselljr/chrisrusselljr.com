/**
 * Says whether a number is growing: against the day, the week and the month before.
 *
 * Nothing is guessed. Two stretches of time are only compared when every day in both was counted, and
 * until then it says when they can be. Today isn't over, so counts stop at yesterday.
 */
import { DAY, dayOf } from "../days.ts";
import type { Days } from "../growth/growth.ts";

/** A month is 30 days here, so that every month is as long as the one before it. */
export const STRETCHES = { day: 1, week: 7, month: 30 } as const;
export type Stretch = keyof typeof STRETCHES;

/** One more on top of three is "33% more", which sounds like a lot. Below this, only the difference is given. */
const ENOUGH_FOR_PERCENT = 10;
/** How much of the past the small charts show. */
const TWELVE_WEEKS = 84;

export interface Change {
  /** What was counted in this stretch, or how many there are now. Null if a day is missing. */
  now: number | null;
  before: number | null;
  difference: number | null;
  /** Null when there's nothing to compare, or too little for a percentage to mean anything. */
  percent: number | null;
  /** When there's nothing to compare yet, the first day there will be. */
  readyOn: string | null;
}

export interface Metric {
  id: string;
  name: string;
  /** For one and for several, like "visit" and "visits". */
  unit: [one: string, several: string];
  /** Counted each day, like visits, or how many there are, like followers. */
  kind: "count" | "level";
  /** A count's last seven whole days, or a level's latest number. Null when there's none. */
  now: number | null;
  /** The last day it has a number for. */
  asOf: string | null;
  changes: Record<Stretch, Change>;
  /** What to know before reading it. */
  note?: string;
  /** One for each of the progress's days. A day without a number is null. */
  points: (number | null)[];
}

export interface Group {
  name: string;
  metrics: Metric[];
}

export interface Progress {
  /** Today, and twice as many as were asked for, so that they can be drawn against the ones before. */
  days: string[];
  groups: Group[];
  /** What might explain a jump. */
  events: { day: string; what: string }[];
}

const after = (day: string, days: number) => dayOf(Date.parse(day) + days * DAY);
const noChange = (readyOn: string | null): Change => ({
  now: null,
  before: null,
  difference: null,
  percent: null,
  readyOn,
});
const add = (numbers: (number | null)[]) => numbers.reduce<number>((sum, one) => sum + one!, 0);

/** The days a report needs, ending today, when this many whole ones are asked for. */
export function daysFor(asked: number, today = dayOf(Date.now())) {
  const length = Math.max(asked * 2, TWELVE_WEEKS) + 1;
  return Array.from({ length }, (_, index) => after(today, index - length + 1));
}

type About = Pick<Metric, "id" | "name" | "unit">;

/**
 * Something counted each day. A day that's missing between `from` and `to` had none, unless `isPatchy`
 * says that nobody looked. Without `from`, it runs from the first number to the last.
 */
export function countOf(
  about: About,
  days: string[],
  numbers: Days,
  { from, to, isPatchy = false }: { from?: string; to?: string; isPatchy?: boolean } = {},
): Metric {
  const known = Object.keys(numbers).sort();
  const [first, last] = [from ?? known[0], to ?? known.at(-1)];
  const valueOn = (day: string) => {
    if (!first || !last || day < first || day > last) return null;
    return numbers[day] ?? (isPatchy ? null : 0);
  };
  const today = days.at(-1)!;
  const yesterday = after(today, -1);
  const end = last && last < yesterday ? last : yesterday;
  const stretch = (length: number, before = 0) =>
    Array.from({ length }, (_, index) => valueOn(after(end, index - before - length + 1)));

  const compare = (length: number): Change => {
    if (!first) return noChange(null);
    const [now, before] = [stretch(length), stretch(length, length)];
    const missing = [...before, ...now].lastIndexOf(null);
    if (missing === -1) return changeFrom(add(before), add(now));
    // Once this many more days have passed, the last one that's missing is behind both stretches.
    const readyOn = after(today, missing + 1);
    return { ...noChange(readyOn), now: now.includes(null) ? null : add(now) };
  };
  const lately = stretch(STRETCHES.week).filter((count) => count !== null);
  return {
    ...about,
    kind: "count",
    now: lately.length ? add(lately) : null,
    asOf: first && first <= end ? end : null,
    changes: { day: compare(1), week: compare(7), month: compare(30) },
    points: days.map(valueOn),
  };
}

/** How many there are of something, like followers. A day that nobody looked is left empty. */
export function levelOf(about: About, days: string[], numbers: Days): Metric {
  const known = Object.keys(numbers).sort();
  const asOf = known.at(-1) ?? null;
  const compare = (length: number): Change => {
    if (!asOf) return noChange(null);
    const start = known.findLast((day) => day <= after(asOf, -length));
    if (!start) {
      const readyOn = after(known[0], length);
      return { ...noChange(readyOn > days.at(-1)! ? readyOn : null), now: numbers[asOf] };
    }
    return changeFrom(numbers[start], numbers[asOf]);
  };
  return {
    ...about,
    kind: "level",
    now: asOf === null ? null : numbers[asOf],
    asOf,
    changes: { day: compare(1), week: compare(7), month: compare(30) },
    points: days.map((day) => numbers[day] ?? null),
  };
}

function changeFrom(before: number, now: number): Change {
  const percent =
    before >= ENOUGH_FOR_PERCENT ? Math.round(((now - before) / before) * 1000) / 10 : null;
  return { now, before, difference: now - before, percent, readyOn: null };
}

/**
 * Adds levels together, such as followers in several places. It starts on the day that all of them
 * have a number, because one that joins later would look like growth.
 */
export function together(levels: Days[]): Days {
  const known = levels.filter((numbers) => Object.keys(numbers).length);
  if (!known.length) return {};
  const start = known
    .map((numbers) => Object.keys(numbers).sort()[0])
    .sort()
    .at(-1)!;
  const latest = known.map(() => 0);
  const total: Days = {};
  for (const day of [...new Set(known.flatMap((numbers) => Object.keys(numbers)))].sort()) {
    known.forEach((numbers, index) => (latest[index] = numbers[day] ?? latest[index]));
    if (day >= start) total[day] = add(latest);
  }
  return total;
}

/**
 * What was added each day, from a total that's read once a day in the morning. So the difference
 * between two mornings belongs to the first. When a morning is missing, nobody knows which day it was.
 */
export function gainsIn(total: Days): Days {
  const gains: Days = {};
  for (const [day, count] of Object.entries(total)) {
    const next = total[after(day, 1)];
    // It only goes down when I take a post off the list.
    if (next !== undefined) gains[day] = Math.max(0, next - count);
  }
  return gains;
}

/**
 * For apps: how every number changed, and the days of only the one they ask for. All of their days would
 * be most of the answer, and slow an agent down.
 */
export function describeProgressForApp(
  { days, groups }: Progress,
  asked: number,
  wanted: string | undefined,
) {
  const daysOf = ({ points }: Metric) =>
    Object.fromEntries(days.map((day, index) => [day, points[index]]).slice(-asked));
  return groups.map(({ name, metrics }) => ({
    name,
    metrics: metrics.map(({ points, ...metric }) =>
      metric.id === wanted ? { ...metric, days: daysOf({ ...metric, points }) } : metric,
    ),
  }));
}
