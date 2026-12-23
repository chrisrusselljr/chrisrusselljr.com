/**
 * The path that the growth page's aircraft fly. Each is ten times as far as the one before, so the first
 * hundred followers move as much as the last ninety thousand.
 */
export const STAGES = [
  { name: "Paper plane", craft: "PaperPlane", from: 0 },
  { name: "Balloon", craft: "Balloon", from: 100 },
  { name: "Airliner", craft: "Airliner", from: 1_000 },
  { name: "Rocket", craft: "Rocket", from: 10_000 },
  { name: "Saucer", craft: "Saucer", from: 100_000 },
] as const;

const LAST = STAGES.length - 1;

/** How far along the path a number is, from 0 to 1. */
export function progress(count: number) {
  if (count < STAGES[1].from) return count / STAGES[1].from / LAST;
  return Math.min(1, (Math.log10(count) - 1) / LAST);
}

/** Where that is in the drawing, in percent from the left and the top. */
export function place(along: number) {
  return { x: 5 + along * 90, y: 82 - along ** 1.7 * 60 };
}

/** The path as an SVG line, from the start to some way along. */
export function pathTo(along: number) {
  const steps = 60;
  const points = Array.from({ length: steps + 1 }, (_, step) => place((along * step) / steps));
  return `M${points.map(({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}`;
}

/** The stage a number has reached, and the one after it. */
export function stageOf(count: number) {
  const index = STAGES.findLastIndex(({ from }) => count >= from);
  return { index, stage: STAGES[index], next: STAGES[index + 1] };
}
