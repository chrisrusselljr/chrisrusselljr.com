/** The charts of one page of the site. */
import type { Growth } from "../../../netlify/lib/growth/report";
import { number, plus, several, shortDay } from "../format";
import { drawChart } from "./chart";

type Trend = Growth["people"]["views"];

/** How many people and AI agents opened one page, and how often Google showed it. */
export function drawPage(growth: Growth) {
  const { people, agents, search, canSee } = growth;
  return [
    trendChart(
      growth,
      "Page views by people",
      people.views,
      several("view", "views"),
      "Nobody yet",
    ),
    trendChart(growth, "Requests by AI agents", agents, several("request", "requests"), "None yet"),
    trendChart(
      growth,
      "Shown in Google",
      search.impressions,
      several("time", "times"),
      canSee.search ? "Nothing yet" : "Not turned on yet",
    ),
  ];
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
