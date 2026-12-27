/** The small picture in each row: twelve weeks as bars, or as a line for something like followers. */
import type { Metric } from "../../../netlify/lib/progress/progress";

const SVG = "http://www.w3.org/2000/svg";
const WEEKS = 12;
const SMALLEST_RANGE = 6;
const [WIDTH, HEIGHT] = [84, 34];

export function drawSpark({ kind, points }: Metric) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "spark");
  svg.setAttribute("viewBox", `0 0 ${WIDTH} ${HEIGHT}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true"); // the changes beside it say the same in words
  const add = (name: string, attributes: Record<string, string | number>) => {
    const shape = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, String(value));
    svg.append(shape);
  };

  if (kind === "level") {
    const recent = points.slice(-WEEKS * 7);
    const known = recent.flatMap((value, day) => (value === null ? [] : [{ value, day }]));
    if (!known.length) return svg;
    const values = known.map(({ value }) => value);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    // One new follower shouldn't look like a leap, so the whole height is never less than a few.
    const range = Math.max(high - low, SMALLEST_RANGE);
    const middle = (high + low) / 2;
    const heightOf = (value: number) => HEIGHT / 2 - ((value - middle) / range) * (HEIGHT - 6);
    const path = known.map(({ value, day }) => `${day + 0.5} ${heightOf(value)}`).join("L");
    add("path", { d: `M${path}${known.length === 1 ? "h.01" : ""}` });
    return svg;
  }

  // Today isn't over, so the weeks end yesterday, like the comparisons.
  const whole = points.slice(0, -1);
  const weeks = Array.from({ length: WEEKS }, (_, index) => {
    const end = whole.length - (WEEKS - 1 - index) * 7;
    const known = whole.slice(Math.max(0, end - 7), Math.max(0, end)).filter((day) => day !== null);
    return known.length ? known.reduce((sum, count) => sum + count, 0) : null;
  });
  const most = Math.max(1, ...weeks.map((count) => count ?? 0));
  weeks.forEach((count, index) => {
    if (count === null) return;
    const height = Math.max(1.5, (count / most) * HEIGHT);
    add("rect", { x: index * 7 + 1, y: HEIGHT - height, width: 5, height, rx: 1 });
  });
  return svg;
}
