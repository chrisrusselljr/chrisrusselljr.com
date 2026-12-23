/** The growth page's charts, and the flight path above them. */
import type { Growth } from "../../../netlify/lib/growth/report";
import { pathTo, place, progress, stageOf } from "../../lib/flight";
import { find } from "../api";
import { drawChart, shortDay } from "../chart";
import { number, plus, several } from "./format";

type Trend = Growth["people"]["views"];

export function showFlight(growth: Growth) {
  const isWhole = !growth.page;
  find("#flight").hidden = !isWhole;
  if (!isWhole) return;
  const known = growth.audience.filter(({ now }) => now !== null);
  const total = known.reduce((sum, { now }) => sum + now!, 0);
  const { index, stage, next } = stageOf(total);
  find("#following").textContent = number(total);
  const missing = growth.audience.filter(({ now }) => now === null).map(({ name }) => name);
  find("#next").textContent = [
    next
      ? `You’re flying the ${stage.name.toLowerCase()}. ${number(next.from - total)} more to the ${next.name.toLowerCase()}.`
      : "You’re flying the saucer. There’s nothing higher.",
    missing.length ? `Not counted yet: ${missing.join(" and ")}.` : "",
    "Someone who follows you in two places counts twice.",
  ]
    .filter(Boolean)
    .join(" ");

  const along = progress(total);
  find(".flown").setAttribute("d", pathTo(along));
  const { x, y } = place(along);
  Object.assign(find("#here").style, { left: `${x}%`, top: `${y}%` });
  document.querySelectorAll(".stage").forEach((element, position) => {
    element.classList.toggle("reached", position <= index);
  });

  find("#audience").replaceChildren(
    ...growth.audience.map(({ id, name, now, asOf, gained, points }) => {
      const byHand =
        (id === "linkedin" && !growth.canSee.linkedin) || (id === "x" && !growth.canSee.x);
      const change = gained === null ? "" : plus(gained);
      const about = byHand && asOf ? `${change} as of ${shortDay(asOf)}`.trim() : change;
      return drawChart({
        title: name,
        lead: now === null ? "–" : number(now),
        about: now === null ? (byHand ? "Add your first number" : "Not checked yet") : about,
        days: growth.days,
        points,
        count: several("follower", "followers"),
        shape: "line",
      });
    }),
  );
}

/** How many people and AI agents came, and how often I was seen elsewhere. */
export function showTrends(growth: Growth) {
  const { people, agents, linkedin, search, canSee, page } = growth;
  find("#site").replaceChildren(
    trendChart(
      growth,
      "Page views by people",
      people.views,
      several("view", "views"),
      "Nobody yet",
    ),
    trendChart(growth, "Requests by AI agents", agents, several("request", "requests"), "None yet"),
  );
  const impressions = trendChart(
    growth,
    "LinkedIn impressions",
    linkedin.impressions,
    several("impression", "impressions"),
    "Add LinkedIn’s export to see these",
  );
  const shown = trendChart(
    growth,
    "Shown in Google",
    search.impressions,
    several("time", "times"),
    canSee.search ? "Nothing yet" : "Not turned on yet",
  );
  // LinkedIn's impressions aren't counted by page.
  find("#seen").replaceChildren(...(page ? [shown] : [impressions, shown]));
}

/** How a count compares with the same stretch of time before it. */
function change({ total, before, points }: Trend, days: string[]) {
  if (before?.total) {
    const percent = Math.round(((total! - before.total) / before.total) * 100);
    return `${plus(percent)}% on the ${several("day", "days")(before.days)} before`;
  }
  if (before) return `None in the ${several("day", "days")(before.days)} before`;
  const first = points.findIndex((count) => count !== null);
  const last = points.findLastIndex((count) => count !== null);
  const known = points.filter((count) => count !== null).length;
  if (known <= last - first) return `${known} of ${points.length} days have a number`;
  return first > 0 ? `Counting since ${shortDay(days[first])}` : "Too early to compare";
}

function trendChart(
  { days, events }: Growth,
  title: string,
  trend: Trend,
  count: (value: number) => string,
  empty: string,
) {
  return drawChart({
    title,
    lead: trend.total === null ? "–" : number(trend.total),
    about: trend.total === null ? empty : change(trend, days),
    days,
    points: trend.points,
    count,
    shape: "bars",
    events,
  });
}
