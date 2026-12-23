/** Runs the mission control page: plans launches, hands out their links, and shows how each did. */
import type { LaunchReport, Launches } from "../../../netlify/lib/launches/report";
import { PLACES } from "../../lib/places";
import { showToast } from "../../scripts/toast";
import { call, find, make } from "../api";
import { shortDay } from "../chart";
import { number, plus } from "../growth/format";
import { attempt } from "../rows";
import { fill } from "../table";

const which = find<HTMLSelectElement>("#which");
const span = find<HTMLSelectElement>("#span");
const dialog = find<HTMLDialogElement>("#planning");
const form = find<HTMLFormElement>("form", dialog);
/** Picked for a new launch. These are where people go to find new things. */
const USUAL = ["hacker-news", "product-hunt", "r-localllama"];

let launches: LaunchReport[] = [];
/** The launch that's being changed, or none for a new one. */
let changing: string | undefined;

const shown = () => launches.find(({ id }) => id === which.value)!;
const resultOf = ({ results }: LaunchReport) =>
  results.find((result) => String(result.span) === span.value)!;
const today = () => new Date().toISOString().slice(0, 10);
const titleOf = ({ name, day }: LaunchReport) => `${name}, ${shortDay(day)}`;
/** Of every 100 views, how many tried it. With no views, there's nothing to say. */
const per100 = (views: number, tried: number | null) =>
  views && tried !== null ? Math.round((tried / views) * 100) : null;

async function load(pick = which.value) {
  const answer = await call<Launches>("GET", "launches");
  launches = answer.launches;
  which.replaceChildren(
    ...launches.map((launch) => make("option", { value: launch.id }, titleOf(launch))),
  );
  if (launches.some(({ id }) => id === pick)) which.value = pick;
  find("[name=project]", form).replaceChildren(
    ...answer.projects.map(({ slug, name }) => make("option", { value: slug }, name)),
  );
  find("#status").textContent = "";
  find("#none").hidden = launches.length > 0;
  find("#launch").hidden = !launches.length;
  if (launches.length) show();
}

function show() {
  const launch = shown();
  const { views, tried, stars, from } = resultOf(launch);
  const hasBegun = launch.day <= today();
  find("#when").textContent = describeTime(launch);
  find("#totals").hidden = !hasBegun;
  const share = per100(views, tried);
  find("#totals").replaceChildren(
    total("Came to look", number(views), views === 1 ? "view of its page" : "views of its page"),
    total(
      "Tried it",
      tried === null ? "–" : number(tried),
      share === null ? "" : `${share} of every 100 views`,
    ),
    total("New stars", stars === null ? "–" : plus(stars), "on GitHub"),
  );
  find("#posting").replaceChildren(...launch.links.map(linkRow));
  fill(
    "#places",
    ["Place", "Views", "Tried it", "Per 100"],
    from.map((row) => [row.name, row.views, row.tried, per100(row.views, row.tried)]),
    hasBegun ? "Nobody has come yet." : "This fills in once it’s out.",
  );
  fill(
    "#others",
    ["Launch", "Views", "Tried it", "Per 100"],
    launches
      .filter(({ day }) => day <= today())
      .map((other) => {
        const { days, views, tried, span } = resultOf(other);
        const name = make(other === launch ? "strong" : "span", {}, titleOf(other));
        const soFar = days < span ? [make("small", {}, `Day ${days} of ${span}`)] : [];
        return [make("div", {}, name, ...soFar), views, tried, per100(views, tried)];
      }),
    "None yet.",
  );
}

function describeTime(launch: LaunchReport) {
  const { days, span } = resultOf(launch);
  const wait = Math.round((Date.parse(launch.day) - Date.parse(today())) / 86_400_000);
  if (wait > 0)
    return `Goes out ${wait === 1 ? "tomorrow" : `in ${wait} days`}. The links work now.`;
  if (days < span) return `Day ${days} of ${span}, so these numbers are still growing.`;
  return "";
}

const total = (name: string, value: string, about: string) =>
  make(
    "div",
    {},
    make("dt", {}, name),
    make("dd", {}, make("strong", {}, value), make("small", {}, about)),
  );

function linkRow({ place, url }: LaunchReport["links"][number]) {
  const { name, rule, post } = PLACES.find(({ id }) => id === place)!;
  const copy = make("button", { type: "button", ariaLabel: `Copy link for ${name}` }, "Copy link");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      showToast(`Copied the link for ${name}.`);
    } catch {
      showToast(url, { isProblem: true }); // it can still be copied by hand
    }
  });
  const open = make(
    "a",
    { className: "button plain", href: post, target: "_blank", ariaLabel: `Open ${name}` },
    "Open",
  );
  return make(
    "li",
    {},
    make("div", {}, make("strong", {}, name), make("small", {}, rule)),
    make("div", { className: "go" }, copy, open),
  );
}

function plan(launch?: LaunchReport) {
  changing = launch?.id;
  find("#planning-title").textContent = launch ? "Change this launch" : "Plan a launch";
  find("#problem").textContent = "";
  if (launch) find<HTMLSelectElement>("[name=project]", form).value = launch.project;
  find<HTMLInputElement>("[name=day]", form).value = launch?.day ?? today();
  const picked: string[] = launch?.places ?? USUAL;
  for (const box of form.querySelectorAll<HTMLInputElement>("[name=places]")) {
    box.checked = picked.includes(box.value);
  }
  dialog.showModal();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = find<HTMLButtonElement>("button", form);
  const data = new FormData(form);
  button.disabled = true;
  try {
    const { id } = await call<{ id: string }>("POST", "launches", {
      id: changing,
      project: data.get("project"),
      day: data.get("day"),
      places: data.getAll("places"),
    });
    await load(id);
    dialog.close();
  } catch (error) {
    find("#problem").textContent = (error as Error).message;
  } finally {
    button.disabled = false;
  }
});

for (const button of document.querySelectorAll(".plan")) {
  button.addEventListener("click", () => plan());
}
find("#change").addEventListener("click", () => plan(shown()));
find("#close").addEventListener("click", () => dialog.close());
find("#remove").addEventListener("click", () =>
  attempt(async () => {
    const launch = shown();
    if (!confirm(`Remove ${titleOf(launch)}? Its links keep working, and visits stay counted.`))
      return;
    await call("DELETE", "launches", { id: launch.id });
    await load();
  }),
);
for (const filter of [which, span]) filter.addEventListener("change", show);
attempt(() => load());
