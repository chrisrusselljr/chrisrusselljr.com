/** Runs the page about my following: loads its numbers, and draws them again when the time changes. */
import type { Growth } from "../../../netlify/lib/growth/report";
import { keepNumbers, lastNumbers } from "../../scripts/owner";
import { call, find, make, SignedOut } from "../api";
import { attempt } from "../rows";
import { showProgress } from "../progress/scoreboard";
import { showFlight } from "./charts";
import { listenToForms } from "./forms";
import { showRepos, showShares, showSources } from "./tables";

const range = find<HTMLSelectElement>("#days");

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
  showProgress(growth.progress!, growth.days.length); // only missing for one page
  showShares(growth, load);
  showRepos(growth);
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

async function load() {
  const asked = range.value;
  const isKnown = showLast(asked);
  find("#status").textContent = isKnown ? "Getting the newest numbers…" : "Loading…";
  const newest = await call<Growth>("GET", `growth?days=${asked}`);
  if (asked !== range.value) return; // someone has picked something else since
  show(asked, newest);
  keepNumbers("growth", shown);
  find("#status").textContent = "";
}

/** Keeps the list of pages that a post can be about up to date, without losing the one that's picked. */
function listPages() {
  const select = find<HTMLSelectElement>("#share select");
  const picked = select.value;
  select.replaceChildren(
    select.options[0],
    ...growth.pages.map(({ path }) =>
      make("option", { value: path }, path === "/" ? "/ (home)" : path),
    ),
  );
  select.value = picked;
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
    ...growth.progress!.groups.flatMap(({ name, metrics }) =>
      metrics
        .filter(({ id }) => /^(linkedin|x)-(?!followers|impressions$)|^x-impressions$/.test(id))
        .map((metric): [string, (number | null)[]] => [
          `${name} ${metric.name.toLowerCase()}`,
          metric.points.slice(-growth.days.length),
        ]),
    ),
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
range.addEventListener("change", () => attempt(load));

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
