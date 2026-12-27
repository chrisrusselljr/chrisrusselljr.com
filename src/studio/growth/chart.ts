/**
 * The growth page's small charts. Each shows one thing in one color, so none needs a legend. Pointing at
 * a day, or moving through them with the arrow keys, shows its number and what I published then.
 */
import { make } from "../api";
import { shortDay } from "../format";

export interface Event {
  day: string;
  what: string;
}

interface Chart {
  /** What it shows, for the heading and for screen readers. */
  title: string;
  /** The number to lead with. */
  lead: string;
  /** A line under it, such as the change. */
  about: string;
  days: string[];
  /** A day without a number is null, and is left empty. */
  points: (number | null)[];
  /** Like "3 page views". */
  count: (value: number) => string;
  /** Bars for what happens each day, or a line for a running total. */
  shape: "bars" | "line";
  events?: Event[];
  /** For a line, the same number of days from before, to draw behind it. */
  earlier?: { name: string; points: (number | null)[] };
}

const SVG = "http://www.w3.org/2000/svg";
/** With more days than this, bars are a week each, or they'd be too thin to see. */
const MOST_BARS = 92;

interface Slot {
  from: string;
  to: string;
  value: number | null;
  /** Days in it without a number, which make its sum too low. */
  missing: number;
  /** What it was at the same point in the time before. */
  earlier: number | null;
}

function toSlots({ days, points, shape, earlier }: Chart): Slot[] {
  const size = shape === "bars" && days.length > MOST_BARS ? 7 : 1;
  const slots: Slot[] = [];
  // Counted back from today, so that the latest week is a whole one.
  for (let end = days.length; end > 0; end -= size) {
    const start = Math.max(0, end - size);
    const known = points.slice(start, end).filter((value) => value !== null);
    const value = known.length ? known.reduce((sum, count) => sum + count, 0) : null;
    slots.unshift({
      from: days[start],
      to: days[end - 1],
      value,
      missing: end - start - known.length,
      earlier: earlier?.points[start] ?? null, // only lines have it, and theirs are a day each
    });
  }
  return slots;
}

export function drawChart(chart: Chart) {
  const { title, lead, about, shape, count, events = [] } = chart;
  const slots = toSlots(chart);
  const known = slots.flatMap(({ value }) => value ?? []);
  const figure = make("figure", { className: "chart" });
  figure.append(
    make(
      "figcaption",
      {},
      make("span", { className: "name" }, title),
      make("strong", {}, lead),
      make("small", {}, about),
    ),
  );
  if (!known.length) return figure;

  // A running total of 5,000 that gains 40 would look flat from zero, so a line starts near its lowest.
  // Bars have to start from zero, because their length is what people compare.
  const before = slots.flatMap(({ earlier }) => earlier ?? []);
  const top = Math.max(...known, ...before);
  const low = Math.min(...known, ...before);
  const bottom = shape === "line" ? Math.max(0, low - Math.max(1, (top - low) * 0.25)) : 0;
  const heightOf = (value: number) => ((value - bottom) / (top - bottom || 1)) * 100;
  const middleOf = (index: number) => ((index + 0.5) / slots.length) * 100;

  const last = slots.at(-1)!;
  const unit = last.from === last.to ? "day" : "week";

  const plot = make("div", { className: "plot", tabIndex: 0, role: "slider" });
  if (shape === "bars") {
    plot.append(
      ...slots.map(({ value }) => {
        const column = make("span", { className: "column" });
        column.style.height = value ? `max(2px, ${heightOf(value)}%)` : "0";
        return column;
      }),
    );
  } else {
    plot.append(drawLine(slots, middleOf, heightOf));
  }

  const eventsIn = ({ from, to }: Slot) => events.filter(({ day }) => day >= from && day <= to);
  slots.forEach((slot, index) => {
    if (!eventsIn(slot).length) return;
    const mark = make("i", { className: "event" });
    mark.style.left = `${middleOf(index)}%`;
    plot.append(mark);
  });

  const hair = make("i", { className: "hair", hidden: true });
  const tip = make("div", { className: "tip", hidden: true });
  const describe = (slot: Slot) => {
    const when =
      slot.from === slot.to
        ? shortDay(slot.from)
        : `${shortDay(slot.from)} to ${shortDay(slot.to)}`;
    const days = slot.missing === 1 ? "1 day" : `${slot.missing} days`;
    const value =
      slot.value === null
        ? "No number"
        : count(slot.value) + (slot.missing ? `, with ${days} missing` : "");
    const then =
      slot.earlier === null ? "" : `${chart.earlier!.name}: ${slot.earlier.toLocaleString()}`;
    return { when, value, then, happened: eventsIn(slot).map(({ what }) => what) };
  };

  let shown = slots.length - 1;
  const show = (index: number) => {
    shown = Math.min(slots.length - 1, Math.max(0, index));
    const { when, value, then, happened } = describe(slots[shown]);
    tip.replaceChildren(
      make("strong", {}, value),
      make("span", {}, when),
      ...(then ? [make("span", {}, then)] : []),
      ...happened.slice(0, 3).map((what) => make("em", {}, what)),
    );
    const x = middleOf(shown);
    hair.style.left = `${x}%`;
    // Leans to one side near an edge, so that it stays on the screen.
    tip.style.left = `${x}%`;
    tip.style.translate = `${-x}% 0`;
    hair.hidden = tip.hidden = false;
    plot.ariaValueNow = String(shown);
    plot.ariaValueText = [`${when}: ${value}`, ...(then ? [then] : []), ...happened].join(". ");
  };
  const hide = () => (hair.hidden = tip.hidden = true);

  plot.ariaLabel = `${title} by ${unit}`;
  plot.ariaValueMin = "0";
  plot.ariaValueMax = String(slots.length - 1);
  show(shown);
  hide();
  plot.addEventListener("pointermove", ({ clientX }) => {
    const { left, width } = plot.getBoundingClientRect();
    show(Math.floor(((clientX - left) / width) * slots.length));
  });
  plot.addEventListener("pointerleave", hide);
  plot.addEventListener("focus", () => show(shown));
  plot.addEventListener("blur", hide);
  plot.addEventListener("keydown", (event) => {
    const to = {
      ArrowLeft: shown - 1,
      ArrowRight: shown + 1,
      Home: 0,
      End: slots.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    show(to);
  });

  plot.append(hair, tip);
  figure.append(
    plot,
    make(
      "div",
      { className: "ends" },
      make("span", {}, shortDay(slots[0].from)),
      ...(shape === "bars" ? [make("span", {}, `Most in a ${unit}: ${top.toLocaleString()}`)] : []),
      make("span", {}, shortDay(last.to)),
    ),
  );
  return figure;
}

/** A line between the days that have a number, with a dot on the last one. */
function drawLine(
  slots: Slot[],
  middleOf: (index: number) => number,
  heightOf: (value: number) => number,
) {
  const dotsFor = (valueOf: (slot: Slot) => number | null) =>
    slots.flatMap((slot, index) => {
      const value = valueOf(slot);
      return value === null ? [] : [{ x: middleOf(index), y: 100 - heightOf(value) }];
    });
  const through = (dots: { x: number; y: number }[]) =>
    dots.map(({ x, y }) => `${x} ${y}`).join("L");
  const dots = dotsFor(({ value }) => value);
  const before = dotsFor(({ earlier }) => earlier);
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const along = through(dots);
  const add = (className: string, d: string) => {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("class", className);
    path.setAttribute("d", d);
    svg.append(path);
  };
  add("wash", `M${dots[0].x} 100L${along}L${dots.at(-1)!.x} 100Z`);
  if (before.length) add("line earlier", `M${through(before)}`);
  add("line", `M${along}`);

  const wrap = make("div", { className: "drawing" });
  const end = make("i", { className: "end" });
  end.style.left = `${dots.at(-1)!.x}%`;
  end.style.top = `${dots.at(-1)!.y}%`;
  wrap.append(svg, end);
  return wrap;
}
