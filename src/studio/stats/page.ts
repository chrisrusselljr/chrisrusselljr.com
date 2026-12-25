/** Fills the page of reader numbers, from what netlify/lib/studio-api/stats.ts adds up. */
import type { PostSummary, Summary } from "../../../netlify/lib/stats/report";
import type { openRemembered } from "../../../netlify/lib/stats/remembered";
import { isOwner, keepNumbers, lastNumbers } from "../../scripts/owner";
import { call, face, find, make, timeAgo } from "../api";
import { number, shortDay } from "../format";
import { attempt } from "../rows";
import { fill } from "../table";

const range = find<HTMLSelectElement>("#days");
const time = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return [minutes && `${minutes} min`, (rest || !minutes) && `${rest} sec`]
    .filter(Boolean)
    .join(" ");
};

async function showPost(path: string) {
  const query = new URLSearchParams({ days: range.value, path });
  const post = await call<PostSummary>("GET", `stats?${query}`);
  find("#post-title").textContent = path;
  find("#post-about").textContent =
    `${number(post.readers)} ${post.readers === 1 ? "read" : "reads"}, in ten equal parts from ` +
    `top to bottom. "Slows down" needs at least five reads.`;
  fill(
    "#parts",
    ["Starts near", "Got here", "Time"],
    post.parts.map((part, index) => {
      const bar = make("span", { className: "fill" });
      bar.style.width = `${part.reachedPercent}%`;
      const name = make("div", {}, part.startsNear ?? `Part ${index + 1}`);
      return [
        make("div", {}, name, make("div", { className: "track" }, bar)),
        `${part.reachedPercent}%`,
        part.slow
          ? make("strong", {}, `${time(part.averageSeconds)}, slows down`)
          : time(part.averageSeconds),
      ];
    }),
  );
  find("#post").hidden = false;
  find("#post-title").focus();
}

function pageName({ path, averageSeconds }: Summary["pages"][number]) {
  if (averageSeconds === undefined) return path;
  const button = make("button", { type: "button", className: "link", textContent: path });
  button.addEventListener("click", () => attempt(() => showPost(path)));
  return button;
}

type Reader = Awaited<ReturnType<ReturnType<typeof openRemembered>["list"]>>[number];

/** Asked for on its own, so that neither list waits for the other. */
async function showRemembered() {
  const say = (message: string) => fill("#readers", [], [], message);
  say("Loading…");
  find("#remembered").hidden = false;
  try {
    showReaders((await call<{ readers: Reader[] }>("GET", "readers")).readers);
  } catch (error) {
    say((error as Error).message);
  }
}

function showReaders(readers: Reader[]) {
  fill(
    "#readers",
    ["Reader", "Last here", "Days", "Pages"],
    readers.map(
      ({ id, name, picture, emails, city, place, device, browser, last, days, views }) => {
        const where = [city, place].filter(Boolean).join(", ") || "Somewhere";
        const link = make(
          "a",
          { href: `/studio/history/?reader=${id}` },
          name ?? emails[0] ?? where,
        );
        const about = [name && emails[0], (name ?? emails[0]) && where, `${device}, ${browser}`]
          .filter(Boolean)
          .join(". ");
        return [
          make("div", {}, ...face(picture), link, make("small", {}, about)),
          last ? shortDay(last) : "",
          number(days),
          number(views),
        ];
      },
    ),
  );
}

function show(stats: Summary) {
  const totals: [string, number][] = [
    ["Visits", stats.visits],
    ["Page views", stats.views],
    ["Words read", stats.wordsRead],
    ["AI agent requests", stats.agentRequests],
  ];
  find("#totals").replaceChildren(
    ...totals.map(([name, value]) =>
      make("div", {}, make("dt", {}, name), make("dd", {}, number(value))),
    ),
  );
  fill(
    "#pages",
    ["Page", "Views", "Finished", "Average time"],
    stats.pages.map((page) => [
      pageName(page),
      number(page.views),
      page.finishedPercent === undefined ? "" : `${page.finishedPercent}%`,
      page.averageSeconds === undefined ? "" : time(page.averageSeconds),
    ]),
  );
  const counted = (list: Summary["sources"]) =>
    list.map(({ name, count }) => [name, number(count)]);
  fill("#sources", ["Source", "Visits"], counted(stats.sources));
  fill("#clicks", ["Link", "Clicks"], counted(stats.clicks));
  fill(
    "#agents",
    ["Agent", "Last here", "Requests"],
    stats.agents.map(({ id, agent, runsOn, identity, purpose, lastAt, requests }) => {
      const query = new URLSearchParams({ agent: id, days: range.value });
      const about = [
        runsOn && runsOn !== "Other" && `on ${runsOn}`,
        identity,
        purpose !== "unknown" && purpose,
      ]
        .filter(Boolean)
        .join(", ");
      return [
        make(
          "div",
          {},
          make("a", { href: `/studio/history/?${query}` }, agent),
          make("small", {}, about),
        ),
        lastAt ? timeAgo(lastAt) : "",
        number(requests),
      ];
    }),
  );
  find("#stats").hidden = false;
}

/** Shows the numbers from last time at once, if they were for as many days. Says whether it could. */
function showLast(days: string) {
  try {
    const last = JSON.parse(lastNumbers("stats") ?? "null");
    if (last?.days !== days) return false;
    show(last.stats);
    return true;
  } catch {
    return false; // an older version of this page kept them
  }
}

async function load() {
  const days = range.value;
  find("#post").hidden = true;
  find("#status").textContent = showLast(days) ? "Getting the newest numbers…" : "Loading…";
  const stats = await call<Summary>("GET", `stats?days=${days}`);
  if (days !== range.value) return; // someone has picked another time since
  const newest = JSON.stringify({ days, stats });
  // Drawing the same numbers again would take the focus off whatever was picked.
  if (newest !== lastNumbers("stats")) show(stats);
  keepNumbers("stats", newest);
  find("#status").textContent = "";
}

/** Footfall shows whole visits, and signs me in with a link that works once. */
const footfall = document.querySelector<HTMLButtonElement>("#footfall");
if (footfall) footfall.hidden = !isOwner();
footfall?.addEventListener("click", () =>
  attempt(async () => location.assign((await call<{ url: string }>("POST", "footfall")).url)),
);

range.addEventListener("change", () => attempt(load));
attempt(load);
if (isOwner()) showRemembered();
