/** Fills the page of reader numbers, from what netlify/functions/studio-stats.mts adds up. */
import type { PostSummary, Summary } from "../../../netlify/lib/stats/report";
import type { openRemembered } from "../../../netlify/lib/stats/remembered";
import { isOwner } from "../../scripts/owner";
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

async function showRemembered() {
  const { readers } = await call<{ readers: Reader[] }>("GET", "readers");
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
  find("#remembered").hidden = false;
}

async function load() {
  const stats = await call<Summary>("GET", `stats?days=${range.value}`);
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
  find("#post").hidden = true;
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
  if (isOwner()) await showRemembered();
  find("#status").textContent = "";
  find("#stats").hidden = false;
}

/** Footfall shows whole visits, and signs me in with a link that works once. */
const footfall = document.querySelector<HTMLButtonElement>("#footfall");
if (footfall) footfall.hidden = !isOwner();
footfall?.addEventListener("click", () =>
  attempt(async () => location.assign((await call<{ url: string }>("POST", "footfall")).url)),
);

range.addEventListener("change", () => attempt(load));
attempt(load);
