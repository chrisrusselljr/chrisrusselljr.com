/** How many readers come back, week by week, out of those who said I can remember them. */
import type { Growth } from "../../../netlify/lib/growth/report";
import { find, make } from "../api";
import { number, several, shortDay } from "../format";
import { fill } from "../table";

export function showReturns({ people, cameBack, weeks }: Growth["readers"]) {
  find("#returns").hidden = false;
  find("#returning").textContent = people
    ? `${number(cameBack)} of ${several("reader", "readers")(people)} came on more than one day in the last eight weeks. ` +
      `This only covers people who said you can remember them, so treat it as a sample.`
    : "Nobody who said you can remember them has been here in the last eight weeks. Everyone else is counted without being recognized, so there’s no telling if they came back.";
  find("#weeks").hidden = !weeks.length;
  const longest = Math.max(0, ...weeks.map(({ back }) => back.length));
  fill(
    "#weeks",
    [
      "First came in the week of",
      "People",
      ...Array.from({ length: longest }, (_, i) => `Week ${i + 2}`),
    ],
    weeks.map(({ week, people, back }) => [
      shortDay(week),
      people,
      ...Array.from({ length: longest }, (_, index) => {
        if (index >= back.length) return "";
        const share = back[index] / people;
        const cell = make("span", { className: "heat" }, `${Math.round(share * 100)}%`);
        cell.style.setProperty("--share", `${Math.round(Math.min(40, share * 70))}%`);
        cell.title = `${back[index]} of ${people} came back`;
        return cell;
      }),
    ]),
    "",
  );
}
