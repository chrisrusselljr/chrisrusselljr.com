/** The growth page's tables: posts elsewhere, who comes back, repositories, pages and sources. */
import type { Growth } from "../../../netlify/lib/growth/report";
import { X } from "../../config";
import { call, find, make, timeAgo } from "../api";
import { shortDay } from "../chart";
import { attempt } from "../rows";
import { number, plus, several } from "./format";

type Cell = string | number | null | Node;

/** My posts on X are read again for a month, so one that I removed would be back the next day. */
const comesBack = (growth: Growth, url: string, day: string) =>
  growth.canSee.x && url.startsWith(`${X}/`) && Date.parse(day) > Date.now() - 31 * 86_400_000;

/** `reload` draws the page again, once a post is removed. */
export function showShares(growth: Growth, reload: () => Promise<void>) {
  const { count, goal } = growth.sharesThisWeek;
  find("#week").hidden = Boolean(growth.page);
  find("#week").textContent =
    count >= goal ? `${count} this week. Goal met.` : `${count} of ${goal} this week`;
  fill(
    "#shares",
    ["Post", "Seen", "Reactions", "Comments", "Reposts", ""],
    growth.shares.map(({ id, url, network, day, about, page, results }) => {
      const remove = make("button", { type: "button", className: "quiet" }, "Remove");
      remove.ariaLabel = `Remove ${about ?? `the ${network} post`} from ${shortDay(day)}`;
      remove.addEventListener("click", () =>
        attempt(async () => {
          if (!confirm("Remove this post and its numbers from here? The post itself stays up."))
            return;
          await call("DELETE", "growth", { share: id });
          await reload();
        }),
      );
      const link = make(
        "a",
        { href: url, target: "_blank", rel: "noopener" },
        about ?? `${network} post`,
      );
      const small = make("small", {}, [network, shortDay(day), page].filter(Boolean).join(", "));
      return [
        make("div", {}, link, small),
        results.impressions ?? null,
        results.reactions ?? null,
        results.comments ?? null,
        results.reposts ?? null,
        comesBack(growth, url, day) ? "" : remove,
      ];
    }),
    "None yet. Add one to see how it does beside your visits.",
  );
}

export function showReturns(growth: Growth) {
  const { people, cameBack, weeks } = growth.readers;
  find("#returning").textContent = people
    ? `${number(cameBack)} of ${several("reader", "readers")(people)} came on more than one day. ` +
      `This only covers people who said you can remember them, so treat it as a sample.`
    : "Nobody who said you can remember them has been here in this time. Everyone else is counted without being recognized, so there’s no telling if they came back.";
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
  fill(
    "#agents",
    ["Assistant", "Days it came", "Requests", "Last here"],
    growth.agentsBack.map(({ agent, days, requests, last }) => [
      agent,
      days,
      requests,
      timeAgo(last),
    ]),
    "None in this time.",
  );
}

export function showRepos(growth: Growth) {
  find("#repos-section").hidden = Boolean(growth.page);
  fill(
    "#repos",
    ["Repository", "Stars", "Gained", "Forks", "Views", "Clones"],
    growth.repos.map(({ name, stars, forks, views, clones }) => [
      name,
      stars.now,
      stars.gained === null ? null : plus(stars.gained),
      forks,
      views,
      clones,
    ]),
    "GitHub hasn’t been checked yet.",
  );
}

/** `pick` shows only one page. */
export function showPages(growth: Growth, pick: (path: string) => void) {
  find("#pages-section").hidden = Boolean(growth.page);
  fill(
    "#pages",
    ["Page", "Views", "AI agents", "Shown in Google", "Shares", "Reposts"],
    growth.pages.map(({ path, views, agents, searchImpressions, shares, reposts }) => {
      const button = make("button", { type: "button", className: "link" }, path);
      button.addEventListener("click", () => pick(path));
      return [button, views.total, agents.total, searchImpressions, shares, reposts];
    }),
    "Nothing in this time.",
  );
}

export function showSources(growth: Growth) {
  const { linkedin, x, traffic, search } = growth.canSee;
  const about = {
    linkedin: linkedin
      ? "Followers and daily impressions, four times a day, through Zernio."
      : "Entered by you, or from LinkedIn’s export. To make it automatic, set ZERNIO_API_KEY in Netlify.",
    x: x
      ? "Followers and how your posts did, once a day, because X charges for each number."
      : "Entered by you. To make it automatic, set X_API_TOKEN in Netlify.",
    github: traffic
      ? "Followers, stars, forks, views and clones, four times a day."
      : "Followers, stars and forks, four times a day. To add views and clones, set GITHUB_STATS_TOKEN in Netlify.",
    search: search
      ? "How often Google shows each page, four times a day. Google is two or three days behind. " +
        (growth.canSubmitSitemap
          ? "It’s also sent your sitemap when you publish."
          : growth.canConnectSearch
            ? "Connect it again to also send Google your sitemap when you publish."
            : "")
      : growth.canConnectSearch
        ? "How often Google shows each page. Connect it with the Google account that has your Search Console. The site reads the numbers, and sends your sitemap when you publish."
        : "Off. To turn it on, set up signing in with Google first.",
    email: "People who asked for new posts by email.",
  };
  const names = {
    linkedin: "LinkedIn",
    x: "X",
    github: "GitHub",
    search: "Google Search",
    email: "Email signups",
  };
  find("#sources").replaceChildren(
    ...growth.sources.map(({ name, checkedAt, problem, isAutomatic }) => {
      const canConnect = { linkedin, search: growth.canConnectSearch };
      const needsMe =
        (name === "linkedin" || name === "search") &&
        canConnect[name] &&
        (problem ||
          !isAutomatic ||
          !growth.canSee[name] ||
          (name === "search" && !growth.canSubmitSitemap));
      return make(
        "li",
        {},
        make("div", {}, names[name], make("small", {}, about[name])),
        make(
          "small",
          { className: problem ? "problem" : "" },
          problem ?? (checkedAt ? `Updated ${timeAgo(checkedAt)}` : "Nothing yet"),
        ),
        ...(needsMe ? [connectButton(name, names[name])] : []),
      );
    }),
  );
}

/** Goes to where I allow it, on their site. page.ts takes it from there once I'm back. */
function connectButton(connect: "linkedin" | "search", name: string) {
  const button = make("button", { type: "button", className: "plain" }, `Connect ${name}`);
  button.addEventListener("click", () => {
    button.disabled = true;
    attempt(async () => {
      const { url } = await call<{ url: string }>("POST", "growth", { connect });
      location.assign(url);
    }).finally(() => (button.disabled = false));
  });
  return button;
}

/** Fills a table. The first column is the row's name. A number that isn't known is a dash. */
function fill(selector: string, headings: string[], rows: Cell[][], empty: string) {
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
