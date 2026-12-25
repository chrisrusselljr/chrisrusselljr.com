/** What keeps the site and Claude's tools quick once there's a lot more of everything. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock, test } from "node:test";
import { openRemembered } from "../netlify/lib/stats/remembered.ts";
import { openStore } from "../netlify/lib/storage/store.ts";
import { claude, contextFor } from "./helpers/studio.ts";

const site = contextFor();
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const dayAgo = (days: number) => ago(days).slice(0, 10);

const save = (store: string, entries: [key: string, entry: object][]) =>
  Promise.all(entries.map(([key, entry]) => openStore(site, store).setJSON(key, entry)));

/** The addresses that were asked for while something ran. */
async function addressesDuring(action: () => Promise<unknown>) {
  const { mock: asked } = mock.method(globalThis, "fetch");
  await action();
  const addresses = asked.calls.map(({ arguments: [input] }) => String(input));
  asked.restore();
  return addresses;
}

test("hundreds of entries are read without opening hundreds of connections", async () => {
  const entries = Array.from({ length: 300 }, (_, index) => [`entry/${index}`, { index }]);
  await save("many", entries as [string, object][]);

  const realFetch = globalThis.fetch;
  let [now, most] = [0, 0];
  mock.method(globalThis, "fetch", async (...request: Parameters<typeof fetch>) => {
    most = Math.max(most, ++now);
    try {
      return await realFetch(...request);
    } finally {
      now--;
    }
  });
  const store = openStore(site, "many");
  const read = await Promise.all(entries.map(([key]) => store.get(String(key), { type: "json" })));
  assert.deepEqual(
    read.map(({ index }) => index),
    entries.map((_, index) => index),
  );
  assert.ok(most > 10 && most <= 100, `${most} at once`);
});

test("a request that fails lets the next one start", async () => {
  const store = openStore(site, "many");
  mock.method(globalThis, "fetch", async () => {
    throw new Error("The connection broke.");
  });
  // More than may run at once, so if failures kept their places, nothing would run after them.
  const tries = Array.from({ length: 150 }, () => store.set("entry", "", { onlyIfNew: true }));
  assert.ok((await Promise.allSettled(tries)).every(({ status }) => status === "rejected"));
  mock.restoreAll();
  await store.set("entry", "here");
  assert.equal(await store.get("entry"), "here");
});

test("Claude's growth numbers stay short and quick, however many pages and visits there are", async () => {
  const pages = Array.from({ length: 80 }, (_, index) => `/blog/post-${index}/`);
  const counts = { views: 3, visits: 2, sources: {}, clicks: {} };
  const requests = pages.map((used) => ({ agent: "Claude", used, at: ago(5) }));
  await save("stats", [
    [
      `days/${dayAgo(5)}`,
      {
        pages: Object.fromEntries(pages.map((path) => [path, counts])),
        agents: { Claude: Object.fromEntries(pages.map((path) => [path, 1])) },
      },
    ],
    [`log/${dayAgo(5)}`, requests],
    ...Array.from({ length: 20 }, (_, index): [string, object] => [`log/${dayAgo(6 + index)}`, []]),
  ]);
  await save(
    "remembered",
    pages.map((path) => [`visits/${randomUUID()}/${dayAgo(5)}_${randomUUID()}`, { path }]),
  );

  const use = await claude();
  const { data: all, text } = await use("get_growth");
  assert.equal(all.people.views.total, 240);
  assert.equal(all.pages.length, 50);
  assert.equal(all.pagesLeftOut, 30);
  assert.deepEqual(all.pages[0].agents, { total: 1, before: null });
  assert.ok(text.length < 25_000, `${text.length} characters`);

  const [page] = pages;
  const { data: one } = await use("get_growth", { page });
  assert.deepEqual([one.people.views.total, one.agents.total, one.readers.people], [3, 1, 1]);
  assert.deepEqual(
    one.pages.map(({ path }: { path: string }) => path),
    [page],
  );
  const asked = await addressesDuring(() => use("get_growth", { page }));
  assert.ok(!asked.some((address) => /\/(visits|log)\/./.test(new URL(address).pathname)));
});

test("someone who's forgotten is gone from what was saved about pages too", async () => {
  const remembered = openRemembered(site);
  const person = { device: "phone", agreedAt: ago(3) };
  const ids = [randomUUID(), randomUUID()];
  await save(
    "remembered",
    ids.flatMap((id): [string, object][] => [
      [`people/${id}`, person],
      ...Array.from({ length: 15 }, (_, index): [string, object] => [
        `visits/${id}/${dayAgo(3)}_${index}`,
        { path: "/", at: ago(3) },
      ]),
    ]),
  );
  const saved = async () => JSON.stringify(await openStore(site, "summaries").get("opened-1"));
  assert.equal((await remembered.listDays("/")).length, 2);
  assert.match(await saved(), new RegExp(ids[0]));

  await remembered.forget(ids[0]);
  assert.doesNotMatch(await saved(), new RegExp(ids[0]));
  assert.equal((await remembered.listDays("/")).length, 1);

  await remembered.clearOld();
  assert.equal(await saved(), "null", "it's worked out again after each night's tidying");
});
