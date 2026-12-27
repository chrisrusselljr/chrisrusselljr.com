/**
 * What's growing and what isn't: a verdict for all the numbers, then a row for each. A row opens to show
 * its chart. netlify/lib/progress/progress.ts works out the comparisons.
 */
import type {
  Change,
  Group,
  Metric,
  Progress,
  Stretch,
} from "../../../netlify/lib/progress/progress";
import { find, make } from "../api";
import { number, plus, several, shortDay } from "../format";
import { drawChart } from "../growth/chart";
import { directionOf, sayChange, shortChange, STRETCH_NAMES } from "./change";
import { drawSpark } from "./spark";

const STRETCHES = Object.keys(STRETCH_NAMES) as Stretch[];
const CHEVRON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>';

/** What's open, kept when newer numbers or another stretch of time are drawn. */
let open: string | null = null;
let isBuiltUp = true;

/** Draws everything into #progress. `length` is how many days the charts show. */
export function showProgress(progress: Progress, length: number) {
  find("#progress").replaceChildren(
    showVerdict(progress.groups.flatMap(({ metrics }) => metrics)),
    ...progress.groups.map((group, index) => showGroup(group, progress, length, index === 0)),
  );
}

function showVerdict(metrics: Metric[]) {
  const box = make("section", { className: "verdict" });
  const directions = (stretch: Stretch) =>
    metrics.map(({ changes }) => directionOf(changes[stretch]));
  const count = (stretch: Stretch, wanted: string) =>
    directions(stretch).filter((direction) => direction === wanted).length;
  const compared = (stretch: Stretch) => metrics.length - count(stretch, "later");
  // While most numbers are too new for a week, a verdict on the few others would mislead.
  const stretch = compared("week") >= metrics.length / 2 ? "week" : "day";
  const total = compared(stretch);
  if (!total) {
    box.append(
      make("p", {}, "It’s too early to compare."),
      make("p", { className: "hint" }, "Each number needs two days before it can go up or down."),
    );
    return box;
  }

  const [up, down, same] = ["up", "down", "same"].map((wanted) => count(stretch, wanted));
  const before = `the ${stretch} before`;
  const balance = make("div", { className: "balance", ariaHidden: "true" });
  for (const [className, size] of Object.entries({ up, same, down })) {
    if (!size) continue;
    const part = make("i", { className });
    part.style.flexGrow = String(size);
    balance.append(part);
  }
  box.append(
    make(
      "div",
      {},
      make(
        "p",
        {},
        `${up} of ${total} ${total === 1 ? "number is" : "numbers are"} up on ${before}.`,
      ),
      make(
        "ul",
        {},
        make("li", { className: "up" }, `▲ ${up} up`),
        make("li", {}, `= ${same} the same`),
        make("li", { className: "down" }, `▼ ${down} down`),
      ),
    ),
    balance,
  );
  const soonest = metrics
    .flatMap(({ changes }) => changes.week.readyOn ?? [])
    .sort()
    .at(0);
  if (soonest) {
    const when = `${count("week", "later")} are too new to compare by week until ${shortDay(soonest)}.`;
    box.append(make("p", { className: "hint" }, when));
  }
  return box;
}

function showGroup(
  { name, metrics }: Group,
  progress: Progress,
  length: number,
  hasLabels: boolean,
) {
  const top = make("div", { className: "columns" }, make("h2", {}, name));
  // Named once, to keep every number on one screen. Each change also says its own for screen readers.
  if (hasLabels) {
    const amount = metrics.every(({ kind }) => kind === "count") ? "7 days" : "Now";
    const labels = [
      amount,
      "12 weeks",
      ...STRETCHES.map((stretch) => STRETCH_NAMES[stretch].label),
    ];
    top.append(...labels.map((label) => make("span", { ariaHidden: "true" }, label)));
  } else if (progress.groups[0].metrics[0].kind !== metrics[0].kind) {
    top.append(make("span", { ariaHidden: "true" }, "7 days"));
  }
  const list = make("ul", { className: "metrics" });
  list.append(...metrics.map((metric) => showRow(metric, progress, length)));
  return make("section", {}, top, list);
}

function showRow(metric: Metric, progress: Progress, length: number) {
  const { id, name, now, kind, asOf, changes } = metric;
  const button = make("button", { type: "button" });
  button.innerHTML = CHEVRON;
  button.append(name);
  const isLate = kind === "level" && asOf && asOf < progress.days.at(-2)!;
  const today = kind === "count" && metric.points.at(-1);
  const about = isLate ? `on ${shortDay(asOf)}` : today ? `+${number(today)} today` : "";
  const row = make(
    "div",
    { className: "metric" },
    make(
      "div",
      { className: "about" },
      button,
      make("small", { className: isLate ? "" : "today" }, about),
    ),
    make("span", { className: "amount" }, now === null ? "–" : number(now)),
    drawSpark(metric),
    ...STRETCHES.map((stretch) => showChange(changes[stretch], kind, stretch)),
  );

  const panel = make("div", { className: "opened", id: `about-${id}` });
  button.setAttribute("aria-controls", panel.id);
  const show = (isOpen: boolean) => {
    button.ariaExpanded = String(isOpen);
    panel.hidden = !isOpen;
    panel.replaceChildren(...(isOpen ? describe(metric, progress, length, () => show(true)) : []));
  };
  button.addEventListener("click", () => {
    const isOpening = open !== id;
    // Only one is open at a time, so that the rows stay close enough to compare.
    find("#progress")
      .querySelector<HTMLButtonElement>(".metric [aria-expanded=true]")
      ?.dispatchEvent(new CustomEvent("fold"));
    open = isOpening ? id : null;
    if (isOpening) show(true);
  });
  button.addEventListener("fold", () => show(false));
  show(open === id);
  return make("li", {}, row, panel);
}

function showChange(change: Change, kind: Metric["kind"], stretch: Stretch) {
  const box = make("span", { className: `change ${directionOf(change)}` });
  const isLater = change.difference === null && change.readyOn;
  box.append(
    ...(isLater ? [make("small", { ariaHidden: "true" }, "from ")] : []),
    make("b", { ariaHidden: "true" }, shortChange(change, kind)),
    make("span", { className: "unseen" }, sayChange(change, kind, stretch)),
  );
  return box;
}

/** The numbers behind the three comparisons, and the chart. */
function describe(metric: Metric, progress: Progress, length: number, redraw: () => void) {
  const { changes, kind } = metric;
  const facts = make("dl");
  facts.append(
    ...STRETCHES.map((stretch) => {
      const { now, before, readyOn } = changes[stretch];
      const names = STRETCH_NAMES[stretch];
      const about =
        before !== null
          ? kind === "level"
            ? `from ${number(before)}`
            : `${number(before)} ${names.before}`
          : readyOn
            ? `Compared from ${shortDay(readyOn)}`
            : "Nothing to compare yet";
      const lead =
        kind === "count" || now === null
          ? now === null
            ? "–"
            : number(now)
          : before === null
            ? "–"
            : plus(now - before);
      return make(
        "div",
        {},
        make("dt", {}, stretch === "day" && metric.asOf ? shortDay(metric.asOf) : names.last),
        make("dd", {}, lead, make("small", {}, about)),
      );
    }),
  );
  const today = kind === "count" && metric.points.at(-1);
  const notes = [metric.note, today && `${number(today)} more today, which isn’t over.`]
    .filter((note) => typeof note === "string")
    .map((note) => make("p", { className: "hint" }, note));
  return [facts, ...notes, ...drawOverTime(metric, progress, length, redraw)];
}

/** Fewer days than this would leave a chart with only a few wide bars. */
const FEWEST_DAYS = 14;

function drawOverTime(metric: Metric, progress: Progress, length: number, redraw: () => void) {
  const { name, unit, kind, asOf } = metric;
  if (!asOf) return [];
  const isCount = kind === "count";
  // A count ends on its last whole day, so that this agrees with the comparisons above it.
  const end = isCount ? progress.days.indexOf(asOf) + 1 : progress.days.length;
  const [now, before] = [end - length, end - 2 * length];
  const earlier = metric.points.slice(Math.max(0, before), now);
  const all = metric.points.slice(now, end);
  // Days from before it was counted would only be an empty space.
  const start = Math.min(
    all.findIndex((count) => count !== null),
    length - FEWEST_DAYS,
  );
  if (start < 0) return [];
  const points = all.slice(start);
  const known = points.filter((count) => count !== null);
  const isCompared = isCount && earlier.length === length && !earlier.includes(null);
  const hasLine = isCompared && isBuiltUp;
  const beforeName = `The ${length} days before`;

  const tools = make("div", { className: "tools" });
  if (hasLine) {
    tools.append(
      make(
        "div",
        { className: "key" },
        make("span", {}, `The last ${length} days`),
        make("span", { className: "earlier" }, beforeName),
      ),
    );
  }
  if (isCount) tools.append(chooseShape(redraw));

  const chart = drawChart({
    title: isCount ? `${name} in the last ${length} days` : name,
    lead: number(isCount ? add(known) : metric.now!),
    about: isCompared
      ? `${number(add(earlier))} in the ${length} days before`
      : isCount
        ? `Counting since ${shortDay(progress.days[now + all.findIndex((count) => count !== null)])}`
        : `${plus(known.at(-1)! - known[0])} in the time shown`,
    days: progress.days.slice(now + start, end),
    points: isCount && isBuiltUp ? buildUp(points) : points,
    count: several(...unit),
    shape: isCount && !isBuiltUp ? "bars" : "line",
    events: progress.events,
    ...(hasLine && { earlier: { name: beforeName, points: buildUp(earlier) } }),
  });
  return [...(tools.hasChildNodes() ? [tools] : []), make("div", { className: "charts" }, chart)];
}

function chooseShape(redraw: () => void) {
  const choice = make("div", { className: "choice", role: "group", ariaLabel: "Draw" });
  for (const [label, value] of [
    ["Built up", true],
    ["Each day", false],
  ] as const) {
    const button = make("button", { type: "button" }, label);
    button.ariaPressed = String(isBuiltUp === value);
    button.addEventListener("click", () => {
      isBuiltUp = value;
      redraw();
      find("#progress .choice [aria-pressed=true]").focus();
    });
    choice.append(button);
  }
  return choice;
}

const add = (counts: (number | null)[]) =>
  counts.reduce<number>((sum, count) => sum + (count ?? 0), 0);

/** Each day's total so far. */
function buildUp(points: (number | null)[]) {
  let total = 0;
  return points.map((count) => (count === null ? null : (total += count)));
}
