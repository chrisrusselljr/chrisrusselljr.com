/** Growth numbers, against a local store and stand-ins for GitHub and Google. */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { GITHUB, SITE, X_NAME } from "../src/config.ts";
import { progress, stageOf } from "../src/lib/flight.ts";
import { readLinkedInExport } from "../src/studio/growth/linkedin-export.ts";
import studioGrowth from "../netlify/lib/studio-api/growth.ts";
import { collect } from "../netlify/lib/growth/collect.ts";
import { openGrowth } from "../netlify/lib/growth/growth.ts";
import { describeGrowth, hideSmallGroups } from "../netlify/lib/growth/report.ts";
import { resubmitSitemap } from "../netlify/lib/growth/search.ts";
import { openStats } from "../netlify/lib/stats/stats.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { signInAs } from "./helpers/passkey.ts";
import { makeSpreadsheet } from "./helpers/spreadsheet.ts";

const ORIGIN = "https://site.test";
const POST = "/blog/a-post/";
const login = new URL(GITHUB).pathname.slice(1);
const context = {
  deploy: { context: "deploy-preview" },
  waitUntil: () => {},
} as unknown as Context;
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

let stopBlobs: () => Promise<void>;

beforeEach(async () => {
  stopBlobs = await startBlobs();
  process.env.GUESTBOOK_KEY = "only-used-in-these-tests";
});

afterEach(async () => {
  mock.restoreAll();
  for (const name of [
    "GITHUB_STATS_TOKEN",
    "GOOGLE_SEARCH_KEY",
    "GOOGLE_SIGN_IN_ID",
    "GOOGLE_SIGN_IN_SECRET",
    "ZERNIO_API_KEY",
    "X_API_TOKEN",
    "URL",
  ])
    delete process.env[name];
  await stopBlobs();
});

const describe = (page?: string, days = 30) => describeGrowth(context, { days, page });

async function studio(
  method: string,
  body?: object,
  role: "owner" | "admin" = "owner",
  cookies = "",
) {
  const headers = { origin: ORIGIN, cookie: `${await signInAs(role, context)}; ${cookies}` };
  const request = new Request(`${ORIGIN}/api/studio/growth`, {
    method,
    headers,
    body: body && JSON.stringify(body),
  });
  return studioGrowth(request, context);
}

/** Answers for the addresses given, and lets the local store through. */
function answerFor(answers: Record<string, (url: URL, options?: RequestInit) => unknown>) {
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (input: string | URL | Request, options?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "localhost") return realFetch(input, options);
    const answer = answers[url.hostname + decodeURIComponent(url.pathname)];
    const said = answer ? answer(url, options) : new Response("{}", { status: 404 });
    return said instanceof Response ? said : Response.json(said);
  });
  mock.method(console, "error", () => {});
}

test("only I can see and change it", async () => {
  assert.equal((await studio("GET", undefined, "admin")).status, 403);
  const entries = [{ network: "x", day: ago(0), followers: 5 }];
  assert.equal((await studio("POST", { entries }, "admin")).status, 403);
  assert.equal((await studio("GET")).status, 200);
});

test("a number I never gave stays empty, and isn't zero", async () => {
  await studio("POST", {
    entries: [
      { network: "linkedin", day: ago(10), followers: 100 },
      { network: "linkedin", day: ago(2), followers: 130 },
    ],
  });
  const { audience, linkedin } = await describe();
  const [followers, x] = audience;
  assert.deepEqual([followers.now, followers.gained, followers.asOf], [130, 30, ago(2)]);
  assert.equal(followers.points.filter((count) => count !== null).length, 2);
  assert.deepEqual([x.now, x.gained], [null, null]);
  assert.ok(linkedin.impressions.points.every((count) => count === null));
});

test("a gap between two exports stays a gap", async () => {
  const entries = [6, 5, 1].map((day) => ({ network: "linkedin", day: ago(day), impressions: 10 }));
  await studio("POST", { entries });
  const { points, total } = (await describe(undefined, 7)).linkedin.impressions;
  assert.deepEqual(points, [10, 10, null, null, null, 10, null]);
  assert.equal(total, 30);
});

test("numbers that are a few days late are compared with as many days before", async () => {
  const enter = (days: number[]) =>
    openGrowth(context).enter(
      days.map((day) => ({ network: "linkedin" as const, day: ago(day), impressions: 100 })),
    );
  const impressions = async () => (await describe()).linkedin.impressions;
  await enter(Array.from({ length: 50 }, (_, index) => index + 10));
  const { total, before } = await impressions();
  assert.deepEqual([total, before], [2000, { days: 20, total: 2000 }]);

  await enter([1]);
  assert.equal((await impressions()).before, null, "a gap in between can't be compared");
});

test("a total without any numbers is empty, and a real zero is zero", async () => {
  const none = await describe();
  assert.deepEqual(
    [none.linkedin.impressions.total, none.search.impressions.total, none.people.views.total],
    [null, null, null],
  );
  await openGrowth(context).save("search", { impressions: { [ago(3)]: 4 } });
  const share = { url: "https://x.com/someone/status/1", day: ago(1), page: POST };
  const resultsOf = async (results: object) => {
    await studio("POST", { shares: [{ ...share, results }] });
    const { searchImpressions, shares, shareImpressions, reposts } = (await describe()).pages[0];
    return [searchImpressions, shares, shareImpressions, reposts];
  };
  assert.deepEqual(await resultsOf({}), [0, 1, null, null]);
  assert.deepEqual(await resultsOf({ reposts: 0 }), [0, 1, null, 0]);
});

test("an address that only looks like LinkedIn's isn't called LinkedIn", async () => {
  const urls = ["https://evil-linkedin.com/a", "https://de.linkedin.com/posts/b"];
  await studio("POST", { shares: urls.map((url) => ({ url, day: ago(1) })) });
  const networks = (await describe()).shares.map(({ network }) => network);
  assert.deepEqual(networks.sort(), ["LinkedIn", "evil-linkedin.com"]);
});

test("days that haven't happened and numbers below zero are refused", async () => {
  const send = async (entry: object) =>
    (await studio("POST", { entries: [{ network: "x", day: ago(0), ...entry }] })).status;
  assert.equal(await send({ followers: 1, day: ago(-2) }), 400);
  assert.equal(await send({ followers: -1 }), 400);
  assert.equal(await send({ followers: 1 }), 200);
});

test("the same post is updated, and an export that covers less can't lower it", async () => {
  const url = "https://www.linkedin.com/posts/someone_an-idea-activity-1";
  const share = { url, day: ago(3), about: "An idea", page: POST };
  const send = (body: object) => studio("POST", { shares: [body] });
  await send({ ...share, results: { impressions: 500, reposts: 2 } });
  await send({ url: `${url}/?utm_source=share`, day: ago(3), results: { impressions: 90 } });
  await send({ url: "https://x.com/someone/status/1", day: ago(1) });

  const { shares, pages, sharesThisWeek } = await describe();
  assert.equal(shares.length, 2);
  const [, linkedin] = shares;
  assert.deepEqual(linkedin.results, { impressions: 500, reposts: 2 });
  assert.deepEqual([linkedin.about, linkedin.network], ["An idea", "LinkedIn"]);
  assert.ok(sharesThisWeek.count <= 2);
  const page = pages.find(({ path }) => path === POST)!;
  assert.deepEqual([page.shares, page.shareImpressions, page.reposts], [1, 500, 2]);
  assert.deepEqual((await describe(POST)).shares.length, 1);

  await studio("DELETE", { share: linkedin.id });
  assert.equal((await describe()).shares.length, 1);
});

test("people and agents are counted apart, for the site and for one page", async () => {
  const stats = openStats(context);
  const view = { day: ago(0), source: "direct", clicks: [] };
  await stats.addView({ ...view, id: crypto.randomUUID(), path: POST });
  await stats.addView({ ...view, id: crypto.randomUUID(), path: "/" });
  await stats.addAgentRequest({ agent: "Claude", used: `${POST} (as Markdown)` });
  await stats.addAgentRequest({ agent: "Claude", used: "read_post", post: "a-post" });
  await stats.addAgentRequest({ agent: "ChatGPT", used: "/llms.txt" });

  const all = await describe();
  assert.deepEqual([all.people.views.total, all.agents.total], [2, 3]);
  assert.equal(
    all.people.views.before,
    null,
    "nothing was counted before, so there's no comparison",
  );
  const counted = all.people.views.points.filter((count) => count !== null);
  assert.deepEqual(counted, [2], "days from before I counted are empty, not zero");
  const one = await describe(POST);
  assert.deepEqual([one.people.views.total, one.agents.total], [1, 2]);
  assert.deepEqual(
    one.agentsBack.map(({ agent, days }) => [agent, days]),
    [["Claude", 1]],
  );
});

test("growth is compared only with a time that was counted from its start", async () => {
  const day = (views: number) => ({
    pages: { "/": { views, visits: views, sources: {}, clicks: {} } },
    agents: {},
  });
  const store = getStore("stats-preview");
  await store.setJSON(`days/${ago(8)}`, day(4));
  await store.setJSON(`days/${ago(1)}`, day(6));
  assert.equal((await describe(undefined, 7)).people.views.before, null);
  await store.setJSON(`days/${ago(13)}`, day(1));
  const { total, before } = (await describe(undefined, 7)).people.views;
  assert.deepEqual([total, before], [6, { days: 7, total: 5 }]);
});

test("readers who come back are grouped by their first week, without saying who they are", async () => {
  const store = getStore("remembered-preview");
  const visit = (id: string, daysAgo: number, path = "/") =>
    store.setJSON(`visits/${id}/${ago(daysAgo)}_${crypto.randomUUID()}`, { path });
  await visit("ada", 15);
  await visit("ada", 8, POST);
  await visit("ada", 1);
  await visit("grace", 15);
  // Grace linked one Google account in two browsers, so she's one person.
  await visit("grace-phone", 1);
  for (const id of ["grace", "grace-phone"])
    await store.setJSON(`accounts/${id}`, { account: "7" });

  const { readers } = await describe();
  assert.deepEqual([readers.people, readers.cameBack], [2, 2]);
  const [first] = readers.weeks;
  assert.equal(first.people, 2);
  assert.equal(first.back[0], 1, "only Ada came the week after");
  assert.doesNotMatch(JSON.stringify(readers), /ada|grace/);
  assert.equal((await describe(POST)).readers.people, 1);

  // My apps don't get groups so small that they'd show what one person did.
  const forApps = async () => hideSmallGroups(await describe()).readers;
  assert.deepEqual(await forApps(), { people: 2, cameBack: null, weeks: [] });
  for (const id of ["joan", "mary", "edith"]) await visit(id, 15);
  const { cameBack, weeks } = await forApps();
  assert.deepEqual([cameBack, weeks.map(({ people }) => people)], [2, [5]]);
});

/** GitHub with one repository. "refuse" says which requests it turns away, and how. */
function answerAsGitHub(refuse: (path: string, options?: RequestInit) => number | undefined) {
  const repo = { fork: false, private: false, stargazers_count: 2, forks_count: 1 };
  const answers = {
    [`users/${login}`]: { followers: 9 },
    [`users/${login}/repos`]: [
      { ...repo, name: "app" },
      { ...repo, name: "someone-elses", fork: true },
    ],
    [`repos/${login}/app/stargazers`]: [
      { starred_at: `${ago(9)}T10:00:00Z` },
      { starred_at: `${ago(4)}T10:00:00Z` },
    ],
    [`repos/${login}/app/traffic/views`]: {
      views: [{ timestamp: `${ago(1)}T00:00:00Z`, count: 12, uniques: 3 }],
    },
    [`repos/${login}/app/traffic/clones`]: { clones: [] },
  };
  answerFor(
    Object.fromEntries(
      Object.entries(answers).map(([path, answer]) => [
        `api.github.com/${path}`,
        (_url: URL, options?: RequestInit) => {
          const status = refuse(path, options);
          return status ? new Response("{}", { status }) : answer;
        },
      ]),
    ),
  );
}

async function gitHub() {
  await collect(context);
  const { repos, audience, sources } = await describe();
  return {
    repos: repos.map(({ name, stars, forks, views }) => [
      name,
      stars.now,
      stars.gained,
      forks,
      views,
    ]),
    followers: audience.find(({ id }) => id === "github")!.now,
    problem: sources.find(({ name }) => name === "github")!.problem,
  };
}

test("GitHub's numbers are saved by day, with the stars from before", async () => {
  process.env.GITHUB_STATS_TOKEN = "a-token";
  answerAsGitHub(() => undefined);
  assert.deepEqual(await gitHub(), { repos: [["app", 2, 2, 1, 12]], followers: 9, problem: null });
});

test("views that GitHub won't give don't hold back the rest", async () => {
  process.env.GITHUB_STATS_TOKEN = "a-token";
  answerAsGitHub((path) => (path.includes("/traffic/") ? 403 : undefined));
  const { problem, ...found } = await gitHub();
  assert.deepEqual(found, { repos: [["app", 2, 2, 1, null]], followers: 9 });
  assert.match(problem!, /views and clones/);
});

test("with a token that has expired, GitHub is asked without it", async () => {
  process.env.GITHUB_STATS_TOKEN = "expired";
  answerAsGitHub((_path, options) =>
    new Headers(options?.headers).has("authorization") ? 401 : undefined,
  );
  const { problem, ...found } = await gitHub();
  assert.deepEqual(found, { repos: [["app", 2, 2, 1, null]], followers: 9 });
  assert.match(problem!, /didn’t accept GITHUB_STATS_TOKEN/);
});

test("stars from before are filled in later if the first try fails", async () => {
  answerAsGitHub((path) => (path.endsWith("/stargazers") ? 403 : undefined));
  assert.deepEqual((await gitHub()).repos, [["app", 2, null, 1, null]]);
  mock.restoreAll();
  answerAsGitHub(() => undefined);
  assert.deepEqual((await gitHub()).repos, [["app", 2, 2, 1, null]]);
});

test("a source that fails says why, and keeps the numbers it had", async () => {
  await openGrowth(context).save("github", { followers: { [ago(1)]: 8 } });
  process.env.GOOGLE_SEARCH_KEY = "not json";
  answerFor({});
  await collect(context);
  const { sources, audience } = await describe();
  const problem = (name: string) => sources.find((source) => source.name === name)!.problem;
  assert.match(problem("github")!, /try again/);
  assert.match(problem("search")!, /whole JSON file/);
  assert.equal(problem("email"), null);
  assert.equal(audience.find(({ id }) => id === "github")!.now, 8);
});

test("Google Search is read by page, and only for this site", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const private_key = privateKey.export({ type: "pkcs8", format: "pem" });
  process.env.GOOGLE_SEARCH_KEY = JSON.stringify({ client_email: "a@b.test", private_key });
  process.env.URL = "https://www.site.test";
  const sites = [{ siteUrl: "https://other.test/" }, { siteUrl: "sc-domain:site.test" }];
  const day = ago(3);
  const asked: string[] = [];
  answerFor({
    "oauth2.googleapis.com/token": () => ({ access_token: "read-only" }),
    "www.googleapis.com/webmasters/v3/sites": () => ({ siteEntry: sites }),
    "www.googleapis.com/webmasters/v3/sites/sc-domain:site.test/searchAnalytics/query": (
      _url,
      options,
    ) => {
      const { dimensions, startDate } = JSON.parse(String(options?.body));
      asked.push(startDate);
      return {
        rows: dimensions.includes("page")
          ? [{ keys: [day, `https://www.site.test${POST}`], clicks: 1, impressions: 7 }]
          : [{ keys: [day], clicks: 2, impressions: 20 }],
      };
    },
  });
  await collect(context);
  const { search } = await describe();
  assert.deepEqual([search.impressions.total, search.clicks.total], [20, 2]);
  assert.equal(search.impressions.points.at(-1), null, "Google hasn't counted today yet");
  assert.equal((await describe(POST)).search.impressions.total, 7);
  assert.equal(asked.at(-1), ago(480), "the first time, as far back as Google goes");

  // Even after weeks without a check, no day is left out.
  await getStore("growth-preview").setJSON("sources/search", {
    numbers: { impressions: { [ago(26)]: 5, [ago(25)]: 5 } },
  });
  await collect(context);
  assert.equal(asked.at(-1), ago(35));

  process.env.URL = "https://elsewhere.test";
  await collect(context);
  const { sources } = await describe();
  assert.match(sources.find(({ name }) => name === "search")!.problem!, /hasn’t given it access/);
});

const ZERNIO = "zernio.com/api/v1";
const accounts = { accounts: [{ _id: "me", platform: "linkedin", isActive: true }] };
const source = async (name: string) =>
  (await describe()).sources.find((source) => source.name === name)!;

const READ_AND_SEND = "https://www.googleapis.com/auth/webmasters";

const SITEMAP = `${SITE}/blog/sitemap.xml`;

/** Stands in for Google once I've said yes there. Changing what it holds changes its answers. */
function answerAsSearchConsole() {
  process.env.GOOGLE_SIGN_IN_ID = "an-id";
  process.env.GOOGLE_SIGN_IN_SECRET = "a-secret";
  process.env.URL = "https://www.site.test";
  const google = {
    asked: [] as URLSearchParams[],
    submitted: [] as (string | undefined)[],
    token: {
      access_token: "for-an-hour",
      refresh_token: "KEEP-SAFE",
      scope: READ_AND_SEND,
    } as object,
    status: 200,
    sites: [{ siteUrl: "sc-domain:site.test", permissionLevel: "siteOwner" }],
  };
  answerFor({
    "oauth2.googleapis.com/token": (_url, options) => {
      google.asked.push(new URLSearchParams(String(options?.body)));
      return Response.json(google.token, { status: google.status });
    },
    "www.googleapis.com/webmasters/v3/sites": () => ({ siteEntry: google.sites }),
    [`www.googleapis.com/webmasters/v3/sites/sc-domain:site.test/sitemaps/${SITEMAP}`]: (
      _url,
      options,
    ) => {
      google.submitted.push(options?.method);
      return new Response(null, { status: 204 });
    },
    "www.googleapis.com/webmasters/v3/sites/sc-domain:site.test/searchAnalytics/query": () => ({
      rows: [{ keys: [ago(3), `https://www.site.test${POST}`], clicks: 1, impressions: 7 }],
    }),
  });
  return google;
}

/** Presses the button, and gives what Google is asked for and the cookie for coming back. */
async function leaveForGoogle() {
  const response = await studio("POST", { connect: "search" });
  const { searchParams } = new URL((await response.json()).url);
  const cookie = response.headers.get("set-cookie")!.split(";")[0];
  const comeBack = (state = searchParams.get("state")!, cookies = cookie) =>
    studio("POST", { allowed: { code: "a-code", state } }, "owner", cookies);
  return { asked: searchParams, comeBack };
}

test("Google Search is connected with my own account", async () => {
  const google = answerAsSearchConsole();
  assert.equal((await studio("POST", { connect: "search" }, "admin")).status, 403);
  assert.deepEqual(
    [(await describe()).canSee.search, (await describe()).canConnectSearch],
    [false, true],
  );
  const { asked, comeBack } = await leaveForGoogle();
  assert.equal(asked.get("scope"), READ_AND_SEND);
  assert.equal(asked.get("access_type"), "offline");
  assert.equal(asked.get("redirect_uri"), `${ORIGIN}/studio/growth/`);
  assert.equal(asked.has("include_granted_scopes"), false);

  assert.equal((await comeBack()).status, 200);
  const verifier = google.asked[0].get("code_verifier")!;
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  assert.equal(challenge, asked.get("code_challenge"));

  await collect(context);
  assert.equal(google.asked[1].get("refresh_token"), "KEEP-SAFE");
  const { canSee, search } = await describe();
  assert.deepEqual([canSee.search, search.impressions.total], [true, 7]);
  assert.equal((await source("search")).problem, null);
  const kept = await getStore("growth-preview").get("search", { type: "text" });
  assert.ok(kept && !kept.includes("KEEP-SAFE"), "a copy of the store can't be used");
});

test("the sitemap is sent again only once I've allowed that, and a read-only connection still reads", async () => {
  const google = answerAsSearchConsole();
  assert.equal(await resubmitSitemap(context), false, "nothing is connected");
  await (await leaveForGoogle()).comeBack();
  assert.equal((await describe()).canSubmitSitemap, true);
  assert.equal(await resubmitSitemap(context), true);
  assert.deepEqual(google.submitted, ["PUT"]);

  // A connection from before the site could send it has nothing that says so.
  const store = getStore("growth-preview");
  await store.set("search", (await store.get("search"))!);
  assert.equal((await describe()).canSubmitSitemap, false);
  assert.equal(await resubmitSitemap(context), false);
  assert.equal(google.submitted.length, 1);
  await collect(context);
  assert.equal((await describe()).search.impressions.total, 7);
});

test("nothing is connected unless I asked, said yes, and used the right account", async () => {
  const google = answerAsSearchConsole();
  const { comeBack } = await leaveForGoogle();
  const refused = async (response: Response, why: RegExp) => {
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, why);
    assert.equal((await describe()).canSee.search, false);
  };
  await refused(await comeBack("made-up"), /started somewhere else/);
  await refused(await comeBack(undefined, ""), /started somewhere else/);
  assert.equal(google.asked.length, 0, "Google isn't asked about someone else's link");

  const { token, sites } = google;
  for (const scope of ["openid", `${READ_AND_SEND}.readonly`]) {
    google.token = { ...token, scope };
    await refused(await comeBack(), /didn’t let the site use/);
  }
  google.token = { ...token, refresh_token: undefined };
  await refused(await comeBack(), /didn’t let the site use/);
  google.token = token;
  for (const siteEntry of [
    [],
    [{ siteUrl: "https://other.test/", permissionLevel: "siteOwner" }],
    [{ siteUrl: "sc-domain:site.test", permissionLevel: "siteUnverifiedUser" }],
  ]) {
    google.sites = siteEntry;
    await refused(await comeBack(), /can’t see this site/);
  }
  google.sites = sites;
  google.status = 400;
  await refused(await comeBack(), /didn’t accept that/);

  delete process.env.GOOGLE_SIGN_IN_ID;
  assert.equal((await studio("POST", { connect: "search" })).status, 400);
  assert.equal((await describe()).canConnectSearch, false);
});

test("when Google takes the connection back, the page says so and keeps the numbers", async () => {
  const google = answerAsSearchConsole();
  await (await leaveForGoogle()).comeBack();
  await collect(context);

  google.status = 503;
  await collect(context);
  assert.match((await source("search")).problem!, /didn’t answer/, "trouble isn't a no");
  google.status = 400;
  await collect(context);
  assert.match((await source("search")).problem!, /connect it again/);
  assert.equal((await describe()).search.impressions.total, 7);

  google.status = 200;
  await collect(context);
  assert.equal((await source("search")).problem, null);
  process.env.GUESTBOOK_KEY = "changed-since-the-last-time";
  await collect(context);
  assert.match((await source("search")).problem!, /connect it again/, "its lock has changed");
});

test("LinkedIn's followers and impressions come by themselves", async () => {
  process.env.ZERNIO_API_KEY = "a-key";
  let from: string | null = null;
  const answers: Parameters<typeof answerFor>[0] = {
    [`${ZERNIO}/accounts`]: () => accounts,
    [`${ZERNIO}/accounts/follower-stats`]: () => ({
      stats: {
        me: [
          { date: ago(3), followers: 100 },
          { date: `${ago(1)}T00:00:00.000Z`, followers: 104 },
        ],
      },
    }),
    [`${ZERNIO}/accounts/me/linkedin-aggregate-analytics`]: (url) => {
      from = url.searchParams.get("fromDate");
      const counted = [{ date: ago(2), count: 50 }];
      return url.searchParams.get("metrics") === "IMPRESSION"
        ? { analytics: { impressions: counted } }
        : { analytics: { reactions: counted, comments: [], shares: [] } };
    },
  };
  answerFor(answers);
  // An export from before doesn't stop the first check from asking for the whole year.
  await studio("POST", { entries: [{ network: "linkedin", day: ago(2), impressions: 7 }] });
  await collect(context);
  const { audience, linkedin } = await describe();
  assert.deepEqual([audience[0].now, audience[0].gained, linkedin.impressions.total], [104, 4, 50]);
  const { reactions } = (await openGrowth(context).readSources()).linkedin.numbers;
  assert.deepEqual(reactions, { [ago(2)]: 50 });
  assert.equal(from, ago(364));
  await collect(context);
  assert.equal(from, ago(12), "then only from a little before the last saved day");

  answers[`${ZERNIO}/accounts/follower-stats`] = () => new Response("{}", { status: 402 });
  await collect(context);
  assert.match((await source("linkedin")).problem!, /followers didn’t arrive.*paid plan/);
  assert.equal((await describe()).audience[0].now, 104);

  answers[`${ZERNIO}/accounts`] = () => ({ accounts: [] });
  await collect(context);
  await studio("POST", { entries: [{ network: "linkedin", day: ago(0), followers: 105 }] });
  assert.match((await source("linkedin")).problem!, /^Connect LinkedIn/, "typing doesn't fix it");
});

test("a LinkedIn connection that could post is pointed out, and a new one's count is used", async () => {
  process.env.ZERNIO_API_KEY = "a-key";
  let more: object = {};
  answerFor({
    [`${ZERNIO}/accounts`]: () => ({ accounts: [{ ...accounts.accounts[0], ...more }] }),
    [`${ZERNIO}/accounts/follower-stats`]: () => ({ stats: {} }),
    [`${ZERNIO}/accounts/me/linkedin-aggregate-analytics`]: () => ({ analytics: {} }),
  });
  const problemWith = async (scopeAreas?: string[] | null) => {
    more = { scopeAreas, followersCount: 88, followersLastUpdated: `${ago(1)}T05:00:00Z` };
    await collect(context);
    return (await source("linkedin")).problem;
  };
  for (const areas of [null, ["analytics"], ["posting", "comments_read"]]) {
    assert.match((await problemWith(areas))!, /can also post/, String(areas));
  }
  for (const areas of [undefined, ["read"], ["analytics", "comments_read", "messaging_read"]]) {
    assert.equal(await problemWith(areas), null, String(areas));
  }
  const followers = async () => {
    const [{ now, asOf }] = (await describe()).audience;
    return [now, asOf];
  };
  assert.deepEqual(await followers(), [88, ago(1)]);

  // Zernio hasn't counted yet, so its 0 isn't a number of followers.
  more = { scopeAreas: ["read"], followersCount: 0 };
  await collect(context);
  assert.deepEqual(await followers(), [88, ago(1)]);
});

test("LinkedIn is connected only to read, never to post", async () => {
  assert.equal((await studio("POST", { connect: "linkedin" })).status, 400);
  process.env.ZERNIO_API_KEY = "a-key";
  let asked = new URLSearchParams();
  let authUrl = "https://www.linkedin.com/oauth";
  answerFor({
    [`${ZERNIO}/profiles`]: () => ({ profiles: [{ _id: "first" }] }),
    [`${ZERNIO}/connect/linkedin`]: ({ searchParams }) => {
      asked = searchParams;
      return { authUrl };
    },
  });
  assert.equal((await studio("POST", { connect: "linkedin" }, "admin")).status, 403);
  const { url } = await (await studio("POST", { connect: "linkedin" })).json();
  assert.equal(url, "https://www.linkedin.com/oauth");
  assert.deepEqual([asked.get("scopes"), asked.get("profileId")], ["read", "first"]);
  for (const unsafe of [
    "javascript:alert(1)",
    "https://evil-linkedin.com/",
    "http://linkedin.com/",
  ]) {
    authUrl = unsafe;
    assert.equal((await studio("POST", { connect: "linkedin" })).status, 400, unsafe);
  }
});

test("a key that was pasted wrong is never shown or logged", async () => {
  for (const name of ["ZERNIO_API_KEY", "X_API_TOKEN", "GITHUB_STATS_TOKEN"]) {
    process.env[name] = "SEC\nRET";
  }
  answerAsGitHub(() => undefined);
  await collect(context);
  const { sources } = await describe();
  for (const name of ["linkedin", "github", ...(X_NAME ? ["x"] : [])]) {
    assert.match(sources.find((source) => source.name === name)!.problem!, /line break/);
  }
  const logged = (console.error as unknown as { mock: { calls: { arguments: unknown[] }[] } }).mock;
  const words = logged.calls.flatMap((call) => call.arguments.map(String)).join();
  assert.doesNotMatch(words + JSON.stringify(sources), /SEC|RET/);
  assert.equal((await describe()).audience.find(({ id }) => id === "github")!.now, 9);
});

test(
  "X is paid for once a day, and keeps what I wrote about a post",
  { skip: !X_NAME },
  async () => {
    process.env.X_API_TOKEN = "a-token";
    const urlOf = (id: string) => `https://x.com/${X_NAME}/status/${id}`;
    await studio("POST", {
      shares: [{ url: `${urlOf("1")}?s=20`, day: ago(1), about: "My own words" }],
    });
    const post = (id: string, link: string) => ({
      id,
      text: "Something  new &amp; good\nhttps://t.co/abc",
      created_at: `${ago(1)}T10:00:00.000Z`,
      entities: { urls: [{ expanded_url: link }] },
      public_metrics: {
        impression_count: 300,
        like_count: 5,
        reply_count: 1,
        retweet_count: 2,
        quote_count: 1,
      },
    });
    // Typing in today's number doesn't stop the posts from being read.
    await studio("POST", { entries: [{ network: "x", day: ago(0), followers: 39 }] });
    let paid = 0;
    answerFor({
      [`api.x.com/2/users/by/username/${X_NAME}`]: () => {
        paid++;
        return { data: { id: "7", public_metrics: { followers_count: 40 } } };
      },
      "api.x.com/2/users/7/tweets": () => ({
        data: [post("1", "https://elsewhere.test/"), post("2", `${SITE}${POST}?a=b`)],
      }),
    });
    await collect(context);
    await collect(context);
    assert.equal(paid, 1);
    const { audience, shares } = await describe();
    assert.equal(audience.find(({ id }) => id === "x")!.now, 40);
    const seen = shares.map(({ url, about, page, results }) => [url, about, page, results.reposts]);
    assert.deepEqual(seen.sort(), [
      [urlOf("1"), "My own words", undefined, 3],
      [urlOf("2"), "Something new & good", POST, 3],
    ]);
  },
);

test("LinkedIn's export is read by its headings, in either format", async () => {
  const url = "https://www.linkedin.com/feed/update/urn:li:activity:1";
  const file = makeSpreadsheet({
    DISCOVERY: [["Overall Performance", "12/1/2026 - 12/21/2026"]],
    ENGAGEMENT: [
      ["Date", "Impressions", "Engagements"],
      ["12/20/2026", "1,204", "31"],
      ["46377", "80", "2"], // how a spreadsheet saves December 21, 2026
    ],
    "TOP POSTS": [
      ["Maximum of 50 posts"],
      [],
      [
        "Post URL",
        "Post publish date",
        "Engagements",
        "",
        "Post URL",
        "Post publish date",
        "Impressions",
      ],
      [url, "12/19/2026", "31", "", url, "12/19/2026", "1,100"],
    ],
    FOLLOWERS: [
      ["Total followers on 12/21/2026", "2,310"],
      [],
      ["Date", "New followers"],
      ["12/21/2026", "4"],
    ],
  });
  const { entries, shares } = await readLinkedInExport(file);
  assert.deepEqual(entries, [
    { network: "linkedin", day: "2026-12-20", impressions: 1204, engagements: 31 },
    {
      network: "linkedin",
      day: "2026-12-21",
      impressions: 80,
      engagements: 2,
      newFollowers: 4,
      followers: 2310,
    },
  ]);
  assert.deepEqual(shares, [
    { url, day: "2026-12-19", results: { engagements: 31, impressions: 1100 } },
  ]);
  await assert.rejects(
    readLinkedInExport(makeSpreadsheet({ Budget: [["Rent", "5"]] })),
    /couldn’t find/,
  );
  await assert.rejects(readLinkedInExport(new Blob(["not a zip"])), /isn’t an .xlsx/);
  await assert.rejects(readLinkedInExport(file.slice(200)), /damaged or cut off/);
  const huge = makeSpreadsheet({ ENGAGEMENT: [["x".repeat(60_000_000)]] });
  await assert.rejects(readLinkedInExport(huge), /too big/);
});

test("dates with the day first are told apart, even early in a month", async () => {
  const daysOf = async (dates: string[]) => {
    const rows = dates.map((date) => [date, "10"]);
    const file = makeSpreadsheet({ ENGAGEMENT: [["Date", "Impressions"], ...rows] });
    return (await readLinkedInExport(file)).entries.map(({ day }) => day);
  };
  assert.deepEqual(await daysOf(["05/12/2026", "06/12/2026"]), ["2026-12-05", "2026-12-06"]);
  assert.deepEqual(await daysOf(["12/5/2026", "12/6/2026"]), ["2026-12-05", "2026-12-06"]);
  assert.deepEqual(await daysOf(["12/12/2026", "12/13/2026"]), ["2026-12-12", "2026-12-13"]);
  assert.deepEqual(await daysOf(["13/12/2026", "12/12/2026"]), ["2026-12-13", "2026-12-12"]);
});

test("each aircraft is ten times as far as the last", () => {
  assert.deepEqual([0, 100, 1000, 10_000, 5_000_000].map(progress), [0, 0.25, 0.5, 0.75, 1]);
  assert.equal(stageOf(99).stage.name, "Paper plane");
  assert.equal(stageOf(1000).next?.name, "Rocket");
  assert.equal(stageOf(200_000).next, undefined);
});
