/** Launches and how they did, against a local store. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { Context } from "@netlify/functions";
import studioLaunches from "../netlify/functions/studio-launches.mts";
import type { Person, Right } from "../netlify/lib/accounts/accounts.ts";
import { openGrowth } from "../netlify/lib/growth/growth.ts";
import { describeLaunches } from "../netlify/lib/launches/report.ts";
import { openBlobs, openStudio } from "../netlify/lib/posts/posts.ts";
import { openStats } from "../netlify/lib/stats/stats.ts";
import { buildServer } from "../netlify/lib/studio-tools/index.ts";
import { SITE } from "../src/config.ts";
import { PLACES, placeOf } from "../src/lib/places.ts";
import { pathOf } from "../src/lib/projects.ts";
import { PROJECTS } from "../src/projects.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { signInAs } from "./helpers/passkey.ts";
import { getStore } from "@netlify/blobs";

const ORIGIN = "https://site.test";
const [project] = PROJECTS;
const page = pathOf(project);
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
afterEach(() => stopBlobs());

async function studio(method: string, body?: object, role: "owner" | "admin" = "owner") {
  const request = new Request(`${ORIGIN}/api/studio/launches`, {
    method,
    headers: { origin: ORIGIN, cookie: await signInAs(role, context) },
    body: body && JSON.stringify(body),
  });
  return studioLaunches(request, context);
}

const plan = (day: string, places = ["hacker-news"]) =>
  studio("POST", { project: project.slug, day, places });

const view = (source?: string, clicks: string[] = [], path = page) =>
  openStats(context).addView({ id: randomUUID(), day: ago(0), path, source, clicks });

/** A day that's over, saved the way closeDays does. */
const saveDay = (day: string, totals: object) =>
  getStore("stats-preview").setJSON(`days/${day}`, {
    pages: { [page]: { clicks: {}, ...totals } },
    agents: {},
  });

const resultFor = async (span: number) =>
  (await describeLaunches(context)).launches[0].results.find((result) => result.span === span)!;

test("only I can see and change them", async () => {
  assert.equal((await studio("GET", undefined, "admin")).status, 403);
  const launch = { project: project.slug, day: ago(0), places: ["x"] };
  assert.equal((await studio("POST", launch, "admin")).status, 403);
  assert.equal((await studio("GET")).status, 200);
});

test("a launch gets a link for each place, and can be changed and removed", async () => {
  const { id } = await (await plan(ago(0), ["hacker-news", "x", "x"])).json();
  const [launch] = (await describeLaunches(context)).launches;
  assert.deepEqual(launch.links, [
    { place: "hacker-news", url: `${SITE}${page}?utm_source=hacker-news` },
    { place: "x", url: `${SITE}${page}?utm_source=x` },
  ]);
  await studio("POST", { id, project: project.slug, day: ago(1), places: ["x"] });
  const { launches } = await describeLaunches(context);
  assert.deepEqual([launches.length, launches[0].day, launches[0].places], [1, ago(1), ["x"]]);
  await studio("DELETE", { id });
  assert.deepEqual((await describeLaunches(context)).launches, []);
});

test("a launch that makes no sense is refused, and says why", async () => {
  const refused = async (change: object) => {
    const launch = { project: project.slug, day: ago(0), places: ["x"], ...change };
    const answer = await studio("POST", launch);
    assert.equal(answer.status, 400);
    return (await answer.json()).error;
  };
  assert.equal(await refused({ project: "not-mine" }), "Pick a project.");
  assert.equal(await refused({ day: "" }), "Pick a day.");
  assert.equal(await refused({ day: ago(800) }), "Pick a day within a year of today.");
  assert.equal(await refused({ places: [] }), "Pick at least one place.");
});

test("views and tries are counted by place, and add up", async () => {
  await plan(ago(0));
  const tried = [`try-${project.slug}`];
  await view("hacker-news", [...tried, ...tried]); // twice is still one person trying it
  await view("news.ycombinator.com"); // came from there without the link
  await view("old.reddit.com");
  await view("made-up-by-someone");
  await view("direct", ["github.com/someone"]);
  await view(undefined, tried); // from another page of this site
  await view("hacker-news", tried, "/resume/"); // another page doesn't count
  const { views, tried: all, from } = await resultFor(7);
  assert.deepEqual([views, all], [6, 2]);
  assert.deepEqual(from[0], { name: "Hacker News", views: 2, tried: 1 });
  assert.deepEqual(
    from.map(({ name }) => name).sort(),
    ["Unknown", "Hacker News", "Other sites", "Reddit", "Your own site"].sort(),
  );
  assert.equal(from.find(({ name }) => name === "Your own site")!.tried, 1);
});

test("only the days of a launch count, and it says how many have begun", async () => {
  await plan(ago(3));
  const day = { views: 10, visits: 10, sources: { x: 10 }, tries: { x: 2 } };
  for (const days of [4, 3, 2]) await saveDay(ago(days), day);
  const [first, week] = [await resultFor(1), await resultFor(7)];
  assert.deepEqual([first.days, first.views, first.tried], [1, 10, 2]);
  assert.deepEqual([week.days, week.views, week.tried], [4, 20, 4]);
});

test("a day from before tries were counted leaves them unknown, not zero", async () => {
  await plan(ago(3));
  await saveDay(ago(3), { views: 10, visits: 10, sources: { x: 10 } });
  const { views, tried, from } = await resultFor(7);
  assert.deepEqual([views, tried, from[0].tried], [10, null, null]);
});

test("a launch that's still to come has links and no numbers", async () => {
  await plan(ago(-5));
  await view("x");
  const [{ links, results }] = (await describeLaunches(context)).launches;
  assert.equal(links.length, 1);
  assert.deepEqual([results[1].days, results[1].views], [0, 0]);
});

test("new stars are counted from the day before, and unknown without one", async () => {
  await plan(ago(3));
  assert.equal((await resultFor(7)).stars, null);
  const repo = new URL(project.repo).pathname.split("/")[2];
  const stars = { [ago(5)]: 4, [ago(4)]: 5, [ago(3)]: 9, [ago(1)]: 25 };
  await openGrowth(context).save("github", { [`${repo}/stars`]: stars });
  assert.deepEqual([(await resultFor(1)).stars, (await resultFor(7)).stars], [4, 20]);
});

test("every place can be told apart", () => {
  for (const { id, hosts } of PLACES) {
    assert.match(id, /^[\w.-]{1,60}$/, "the counter drops anything else");
    for (const source of [id, ...hosts]) assert.equal(placeOf(source)?.id, id);
  }
  assert.equal(placeOf("notreddit.com"), undefined);
});

/** Uses a tool of my private server, as my own Claude or one that can only read. */
async function callMine(name: string, input = {}, can: Right[] = ["draft"]) {
  const person = { id: "owner", name: "Me", role: "owner", passkeys: [] } as unknown as Person;
  const [mine, its] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await buildServer(context, ORIGIN, { id: "x", person, app: "Claude", can }).connect(its);
  await client.connect(mine);
  const { content, isError } = await client.callTool({ name, arguments: input });
  await client.close();
  const [{ text }] = content as { text: string }[];
  return isError ? { error: text } : JSON.parse(text);
}

test("my Claude can prepare a whole launch, change it, read it back and remove it", async () => {
  const { places, projects } = await callMine("get_launches");
  assert.equal(places.length, PLACES.length);
  assert.equal(projects[0].page, SITE + page);
  const asked = { project: project.slug, day: ago(0), places: ["product-hunt", "hacker-news"] };
  const { id: launch } = await callMine("plan_launch", asked);
  const to = { launch, place: "product-hunt" };
  const pictures = ["/images/one.webp"];
  const { savedAt } = await callMine("prepare_launch_post", { ...to, title: "One", pictures });
  const next = { ...to, text: "Two", replaces: savedAt };
  const saved = await callMine("prepare_launch_post", next);
  await callMine("plan_launch", { ...asked, id: launch, day: ago(1) }); // its posts stay
  const { launches } = await callMine("get_launches");
  assert.deepEqual(launches[0].posts["product-hunt"], {
    ...{ title: "One", text: "Two", notes: "", video: "", pictures },
    savedAt: saved.savedAt,
  });
  assert.equal(launches[0].day, ago(1));
  await callMine("remove_launch", { id: launch });
  assert.deepEqual((await callMine("get_launches")).launches, []);
  assert.match((await callMine("plan_launch", { ...asked, id: launch })).error, /no launch/);
  assert.match((await callMine("plan_launch", asked, [])).error, /not found/i);
});

test("a prepared post keeps to its place's rules, and says why when it doesn't", async () => {
  const places = ["hacker-news", "product-hunt", "x"];
  const { id: launch } = await (await plan(ago(0), places)).json();
  const refused = async (place: string, change: object) =>
    (await callMine("prepare_launch_post", { launch, place, ...change })).error;
  assert.match(await refused("hacker-news", { text: "Hi" }), /doesn't allow AI-written posts/);
  assert.match(await refused("hacker-news", { title: "Hi" }), /doesn't allow AI-written posts/);
  assert.equal(await refused("hacker-news", { notes: "It's free." }), undefined);
  assert.match(await refused("product-hunt", { title: "a".repeat(61) }), /60 characters.*61/);
  assert.match(await refused("x", { title: "Hi" }), /no title/);
  assert.match(await refused("x", { text: `See ${SITE}${page}` }), /utm_source=x/);
  const link = `${SITE}${page}?utm_source=x&more=${"a".repeat(300)}`;
  assert.equal(await refused("x", { text: `See ${link}` }), undefined, "X shortens links");
  assert.match(await refused("youtube", { text: "Hi" }), /isn't planned/);
  assert.match(await refused("x", { pictures: ["https://elsewhere.test/a.png"] }), /on this site/);
});

test("I can write where Claude can't, and neither of us overwrites the other", async () => {
  const { id: launch } = await (await plan(ago(0))).json();
  const mine = { launch, place: "hacker-news", text: "My own words." };
  assert.equal((await studio("PUT", mine)).status, 200);
  const answer = await studio("PUT", { ...mine, text: "From an old tab." });
  assert.equal(answer.status, 409);
  assert.match((await answer.json()).error, /changed since/);
  const { launches } = await describeLaunches(context);
  assert.equal(launches[0].posts["hacker-news"].text, "My own words.");
  assert.equal((await studio("PUT", mine, "admin")).status, 403);
});

test("a picture that a launch uses isn't unused", async () => {
  const name = `${randomUUID()}-10x10.webp`;
  await openBlobs(context).set(`images/${name}`, "a picture");
  const studio = openStudio(context, "Claude");
  assert.deepEqual(await studio.unusedImages(), [name]);
  const { id: launch } = await (await plan(ago(0), ["x"])).json();
  await callMine("prepare_launch_post", { launch, place: "x", pictures: [`/media/${name}`] });
  assert.deepEqual(await studio.unusedImages(), []);
});
