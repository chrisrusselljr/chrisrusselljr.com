/** Whether each number is growing, and when it's too early to say. */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { isShare, SHARE_ON } from "../src/lib/sharing.ts";
import stats from "../netlify/lib/studio-api/stats.ts";
import { countOf, daysFor, gainsIn, levelOf, together } from "../netlify/lib/progress/progress.ts";
import type { Website } from "../netlify/lib/progress/website.ts";
import { openReplies, type Reply } from "../netlify/lib/visitors/replies.ts";
import { openGrowth } from "../netlify/lib/growth/growth.ts";
import { openStore } from "../netlify/lib/storage/store.ts";
import { openGuestbook } from "../netlify/lib/visitors/guestbook.ts";
import { signInAs } from "./helpers/passkey.ts";
import { claude, contextFor, ORIGIN } from "./helpers/studio.ts";

const context = contextFor();
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const days = daysFor(30);
const about = { id: "visits", name: "Visits", unit: ["visit", "visits"] as [string, string] };
/** One number a day, the last of them yesterday. */
const upToYesterday = (...counts: number[]) =>
  Object.fromEntries(counts.map((count, index) => [ago(counts.length - index), count]));

test("a week is compared with the week before, and today isn't in either", () => {
  const numbers = { ...upToYesterday(...Array(7).fill(10), ...Array(7).fill(15)), [ago(0)]: 999 };
  const { now, changes } = countOf(about, days, numbers);
  assert.equal(now, 105);
  assert.deepEqual(changes.week, {
    now: 105,
    before: 70,
    difference: 35,
    percent: 50,
    readyOn: null,
  });
  assert.deepEqual([changes.day.difference, changes.day.percent], [0, 0]);
});

test("a percentage needs something to be a percentage of", () => {
  const { day } = countOf(about, days, upToYesterday(1, 4)).changes;
  assert.deepEqual([day.difference, day.percent], [3, null]);
  assert.equal(countOf(about, days, upToYesterday(10, 5)).changes.day.percent, -50);
  assert.equal(countOf(about, days, upToYesterday(0, 5)).changes.day.percent, null);
});

test("until both weeks were counted, it says when they will be", () => {
  const counted = countOf(about, days, {}, { from: ago(4), to: ago(0) });
  assert.equal(counted.changes.day.difference, 0);
  const { week, month } = counted.changes;
  assert.deepEqual([week.difference, week.readyOn], [null, ago(-10)]);
  assert.equal(month.readyOn, ago(-56));
  // On the day it promised, it can.
  const later = daysFor(30, ago(-10));
  const then = countOf(about, later, {}, { from: ago(4), to: ago(-10) });
  assert.deepEqual([then.changes.week.difference, then.changes.week.readyOn], [0, null]);
  const dayBefore = daysFor(30, ago(-9));
  const early = countOf(about, dayBefore, {}, { from: ago(4), to: ago(-9) });
  assert.equal(early.changes.week.readyOn, ago(-10));
});

test("a day nobody looked isn't a day without any", () => {
  const { [ago(3)]: _gone, ...numbers } = upToYesterday(...Array(14).fill(10));
  const patchy = countOf(about, days, numbers, { isPatchy: true }).changes.week;
  assert.deepEqual([patchy.now, patchy.difference], [null, null]);
  assert.equal(countOf(about, days, numbers).changes.week.now, 60);
  assert.equal(countOf(about, days, {}).now, null);
});

test("followers are compared with how many there were", () => {
  const { now, asOf, changes } = levelOf(about, days, { [ago(9)]: 90, [ago(1)]: 99, [ago(0)]: 98 });
  assert.deepEqual([now, asOf], [98, ago(0)]);
  assert.deepEqual([changes.day.difference, changes.week.difference], [-1, 8]);
  assert.deepEqual([changes.month.difference, changes.month.readyOn], [null, ago(-21)]);
  const old = levelOf(about, days, { [ago(20)]: 1, [ago(18)]: 2 }).changes.week;
  assert.equal(old.readyOn, null, "it's waiting for a number, not for a day");
});

test("a place that's counted later doesn't look like new followers", () => {
  const first = { [ago(3)]: 100, [ago(2)]: 101, [ago(0)]: 103 };
  assert.deepEqual(together([first, { [ago(2)]: 40, [ago(1)]: 41 }, {}]), {
    [ago(2)]: 141,
    [ago(1)]: 142,
    [ago(0)]: 144,
  });
});

test("what a total gained belongs to the day before it was read", () => {
  const total = { [ago(5)]: 10, [ago(4)]: 14, [ago(2)]: 20, [ago(1)]: 18 };
  assert.deepEqual(gainsIn(total), { [ago(5)]: 4, [ago(2)]: 0 });
});

test("the share buttons count as shares, and other links don't", () => {
  const { host, pathname } = new URL(SHARE_ON.linkedin);
  assert.ok(isShare(host.replace(/^www\./, "") + pathname));
  assert.ok(isShare("x.com/intent/post") && isShare("copy-link"));
  assert.ok(!isShare("linkedin.com/in/someone/") && !isShare("follow-x"));
});

const get = async (role: "owner" | "admin"): Promise<Website> => {
  const cookie = await signInAs(role, context);
  const request = new Request(`${ORIGIN}/api/studio/stats?days=7`, { headers: { cookie } });
  return (await stats(request, context)).json();
};
const metricsOf = ({ progress }: Website) =>
  new Map(progress.groups.flatMap(({ metrics }) => metrics.map((one) => [one.id, one])));

async function fillSite() {
  const reads = {
    readers: 4,
    finished: 2,
    seconds: 9,
    wordsRead: 800,
    reached: [],
    partSeconds: [],
  };
  const page = (views: number, clicks = {}) => ({
    pages: { "/blog/hi/": { views, visits: views, sources: {}, clicks, reads } },
    agents: {},
  });
  const store = openStore(context, "stats");
  for (let day = 1; day <= 14; day++) {
    await store.setJSON(
      `days/${ago(day)}`,
      page(day <= 7 ? 6 : 3, day === 2 ? { "copy-link": 3 } : {}),
    );
  }
  const reply = (kind: Reply["kind"], day: number): Reply => ({
    kind,
    name: kind,
    message: "Hi",
    createdAt: `${ago(day)}T10:00:00.000Z`,
  });
  const replies = openReplies(context);
  for (const one of [reply("person", 1), reply("person", 9), reply("author", 1), reply("agent", 1)])
    await replies.add("hi", one);
  await replies.add("hi", reply("person", 2));
  await openGuestbook(context).add({ name: "A", message: "B", createdAt: `${ago(3)}T10:00:00Z` });
  await openGrowth(context).save("search", { impressions: { [ago(3)]: 4 } });
}

test("the website's numbers: who came, what was read, and who answered or shared", async () => {
  mock.method(console, "error", () => {});
  await fillSite();
  const website = await get("owner");
  const metrics = metricsOf(website);
  const week = (id: string) => {
    const { now, before } = metrics.get(id)!.changes.week;
    return [now, before];
  };
  assert.deepEqual(week("visits"), [42, 21]);
  assert.deepEqual(week("opened"), [28, 28]);
  assert.deepEqual(week("finished"), [14, 14]);
  assert.deepEqual(week("replies"), [2, 1], "my own answers aren't replies");
  assert.deepEqual(week("notes"), [1, 0]);
  assert.deepEqual(week("shares"), [3, 0]);
  const [page] = website.pages;
  assert.deepEqual([page.path, page.replies, page.shares], ["/blog/hi/", 2, 3]);
  assert.ok(metrics.has("google-shown"));
  assert.ok(!metricsOf(await get("admin")).has("google-shown"), "only I see that");
});

test("a site that nobody has opened yet has no numbers, and not zeros", async () => {
  const metrics = metricsOf(await get("owner"));
  for (const id of ["visits", "replies", "agents"]) {
    assert.equal(metrics.get(id)!.now, null, id);
    assert.equal(metrics.get(id)!.changes.day.readyOn, null, id);
  }
});

test("Claude gets how each number changed, and the days of the one it asks for", async () => {
  mock.method(console, "error", () => {});
  await fillSite();
  await openGrowth(context).save("linkedin", { followers: { [ago(1)]: 10, [ago(0)]: 12 } });
  const use = await claude();
  const { data } = await use("get_reader_stats", { days: 7, metric: "visits" });
  const [visits, views] = data.progress[0].metrics;
  assert.deepEqual([visits.changes.week.percent, Object.keys(visits.days).length], [100, 7]);
  assert.equal(views.days ?? views.points, undefined);
  const { data: growth } = await use("get_growth", { days: 7 });
  assert.equal(growth.progress[0].metrics[0].changes.day.difference, 2);
  assert.equal((await use("get_growth", { days: 7, page: "/" })).data.progress, null);
});
