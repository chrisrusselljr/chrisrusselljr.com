/** Puts a change into words and a color. The arrow and the sign say it too, for anyone who can't tell them apart. */
import type { Change, Metric, Stretch } from "../../../netlify/lib/progress/progress";
import { number, shortDay } from "../format";

/** Past this, a percentage is harder to picture than the difference. */
const MOST_PERCENT = 999;

export const STRETCH_NAMES: Record<Stretch, { label: string; last: string; before: string }> = {
  day: { label: "Day", last: "Last day", before: "the day before" },
  week: { label: "Week", last: "Last 7 days", before: "the 7 days before" },
  month: { label: "Month", last: "Last 30 days", before: "the 30 days before" },
};

export type Direction = "up" | "down" | "same" | "later";

export function directionOf({ difference }: Change): Direction {
  if (difference === null) return "later";
  return difference > 0 ? "up" : difference < 0 ? "down" : "same";
}

/** Like "▲ 24%". Followers get the difference, because 3 more out of 1,000 would round to nothing. */
export function shortChange(change: Change, kind: Metric["kind"]) {
  const direction = directionOf(change);
  if (direction === "later") return change.readyOn ? shortDay(change.readyOn) : "–";
  if (direction === "same") return "Same";
  const { difference, percent } = change;
  const whole = Math.abs(Math.round(percent ?? 0));
  const isPercent = kind === "count" && whole > 0 && whole <= MOST_PERCENT;
  const amount = isPercent ? `${whole}%` : number(Math.abs(difference!));
  return `${direction === "up" ? "▲" : "▼"} ${amount}`;
}

/** The same as a sentence, for screen readers. */
export function sayChange(change: Change, kind: Metric["kind"], stretch: Stretch) {
  const { label, before } = STRETCH_NAMES[stretch];
  const direction = directionOf(change);
  if (direction === "later") {
    return change.readyOn
      ? `${label}: can be compared from ${shortDay(change.readyOn)}`
      : `${label}: nothing to compare yet`;
  }
  if (direction === "same") return `${label}: the same as ${before}`;
  return `${label}: ${direction} ${shortChange(change, kind).slice(2)} on ${before}`;
}
