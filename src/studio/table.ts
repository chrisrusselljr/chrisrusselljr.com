/** Fills the tables of the growth and mission control pages. */
import { find, make } from "./api";
import { number } from "./growth/format";

type Cell = string | number | null | Node;

/** The first column is the row's name. A number that isn't known is a dash. */
export function fill(selector: string, headings: string[], rows: Cell[][], empty: string) {
  const table = find(selector);
  if (!rows.length) {
    table.replaceChildren(make("tbody", {}, make("tr", {}, make("td", {}, empty))));
    return;
  }
  const show = (cell: Cell) =>
    cell === null ? "–" : typeof cell === "number" ? number(cell) : cell;
  table.replaceChildren(
    make(
      "thead",
      {},
      make(
        "tr",
        {},
        ...headings.map((text) => (text ? make("th", { scope: "col" }, text) : make("td"))),
      ),
    ),
    make(
      "tbody",
      {},
      ...rows.map(([name, ...cells]) =>
        make(
          "tr",
          {},
          make("th", { scope: "row" }, show(name)),
          ...cells.map((cell) => make("td", {}, show(cell))),
        ),
      ),
    ),
  );
}
