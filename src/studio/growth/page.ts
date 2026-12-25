/** Runs the growth page: loads its numbers, and draws them again when a filter changes. */
import type { Growth } from "../../../netlify/lib/growth/report";
import { keepNumbers, lastNumbers } from "../../scripts/owner";
import { call, find, make, SignedOut } from "../api";
import { attempt } from "../rows";
import { showFlight, showTrends } from "./charts";
import { listenToForms } from "./forms";
import { showPages, showRepos, showReturns, showShares, showSources } from "./tables";

const range = find<HTMLSelectElement>("#days");
const pagePicker = find<HTMLSelectElement>("#page");

let growth: Growth;
/** What's on the page now, to not draw the same again. */
let shown = "";

function show(asked: string, newest: Growth) {
  const numbers = JSON.stringify({ asked, growth: newest });
  if (numbers === shown) return;
  shown = numbers;
  growth = newest;
  listPages();
  showFlight(growth);
  showTrends(growth);
  showShares(growth, load);
  showReturns(growth);
  showRepos(growth);
  showPages(growth, pick);
  showSources(growth);
  find("#growth").hidden = false;
}

/** Shows the numbers from last time at once, if they were for the same choices. Says whether it could. */
function showLast(asked: string) {
  try {
    const last = JSON.parse(lastNumbers("growth") ?? "null");
    if (last?.asked !== asked) return false;
    show(asked, last.growth);
    return true;
  } catch {
    return false; // an older version of this page kept them
  }
}

function choices() {
  const query = new URLSearchParams({ days: range.value });
  if (pagePicker.value) query.set("page", pagePicker.value);
  return query.toString();
}

async function load() {
  const asked = choices();
  const isKnown = showLast(asked);
  find("#status").textContent = isKnown ? "Getting the newest numbers…" : "Loading…";
  const newest = await call<Growth>("GET", `growth?${asked}`);
  if (asked !== choices()) return; // someone has picked something else since
  show(asked, newest);
  // The page always opens on the whole site.
  if (!newest.page) keepNumbers("growth", shown);
  find("#status").textContent = "";
}

function pick(path: string) {
  pagePicker.value = path;
  attempt(load);
  scrollTo({ top: 0 });
}

/** Keeps the page's list up to date, without losing the one that's picked. */
function listPages() {
  if (growth.page) return;
  for (const select of [pagePicker, find<HTMLSelectElement>("#share select")]) {
    const picked = select.value;
    select.replaceChildren(
      select.options[0],
      ...growth.pages.map(({ path }) =>
        make("option", { value: path }, path === "/" ? "/ (home)" : path),
      ),
    );
    select.value = picked;
  }
}

/** Every day's numbers. A day without one is left empty. */
function download() {
  const columns: [string, (number | null)[]][] = [
    ["Page views", growth.people.views.points],
    ["Visits", growth.people.visits.points],
    ["AI agent requests", growth.agents.points],
    ["Google impressions", growth.search.impressions.points],
    ["Google clicks", growth.search.clicks.points],
    ["LinkedIn impressions", growth.linkedin.impressions.points],
    ["LinkedIn new followers", growth.linkedin.newFollowers.points],
    ...growth.audience.map(({ name, points }): [string, (number | null)[]] => [name, points]),
  ];
  const rows = [
    ["Day", ...columns.map(([name]) => name)],
    ...growth.days.map((day, index) => [day, ...columns.map(([, points]) => points[index] ?? "")]),
  ];
  const file = new Blob([rows.map((row) => row.join(",")).join("\n")], { type: "text/csv" });
  const link = make("a", { href: URL.createObjectURL(file), download: "growth.csv" });
  link.click();
  URL.revokeObjectURL(link.href);
}

listenToForms(load);
find("#download").addEventListener("click", download);
find("#check").addEventListener("click", ({ currentTarget }) => {
  const button = currentTarget as HTMLButtonElement;
  button.disabled = true;
  attempt(async () => {
    await call("POST", "growth", { check: true });
    await load();
  }).finally(() => (button.disabled = false));
});
for (const filter of [range, pagePicker]) filter.addEventListener("change", () => attempt(load));

// LinkedIn and Google send me back here, with how it went in the address. Only Google adds a state.
const cameBackWith = new URLSearchParams(location.search);
const [code, state] = [cameBackWith.get("code"), cameBackWith.get("state")];
const hasFailed = cameBackWith.has("error");
const isConnected = cameBackWith.has("connected") || Boolean(code && state);
if (isConnected || hasFailed) history.replaceState(null, "", location.pathname);
attempt(async () => {
  let problem = hasFailed
    ? `${state ? "Google Search" : "LinkedIn"} wasn’t connected. Please try again.`
    : "";
  if (isConnected) {
    try {
      if (code && state) await call("POST", "growth", { allowed: { code, state } });
      await call("POST", "growth", { check: true });
    } catch (error) {
      if (error instanceof SignedOut) throw error;
      problem = (error as Error).message;
    }
  }
  await load();
  if (problem) throw new Error(problem);
});
