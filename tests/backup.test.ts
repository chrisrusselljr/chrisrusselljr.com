/** Backups, from a local site to a stand-in for the storage, and back into an empty site. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { generateIdentity, identityToRecipient } from "age-encryption";
import backUpSite from "../netlify/functions/back-up.mts";
import jobs from "../netlify/functions/jobs.mts";
import watchJobs from "../netlify/functions/watch-jobs.mts";
import type { Me } from "../netlify/lib/accounts/auth.ts";
import { openConnections } from "../netlify/lib/accounts/connections.ts";
import { backUp } from "../netlify/lib/backup/backup.ts";
import {
  findDifferences,
  listSnapshots,
  readSnapshot,
  restore,
} from "../netlify/lib/backup/restore.ts";
import { openVault, type Vault } from "../netlify/lib/backup/vault.ts";
import { JOBS } from "../netlify/lib/jobs.ts";
import { startBlobs } from "./helpers/blobs.ts";
import { startVault } from "./helpers/vault.ts";

const live = { deploy: { context: "production" } } as unknown as Context;
const preview = { deploy: { context: "deploy-preview" } } as unknown as Context;
const NIGHT = new Date("2026-12-24T04:00:00.000Z");
const PICTURE = new Uint8Array([0, 255, 254, 128, 10, 13, 0]);

const privateKey = await generateIdentity();
const publicKey = await identityToRecipient(privateKey);

let stopBlobs: () => Promise<void>;
let storage: Awaited<ReturnType<typeof startVault>>;
let vault: Vault;
/** What the site emailed. */
let emails: { subject: string; text: string }[];

const openStore = (name: string) => getStore({ name, consistency: "strong" });
const run = (context = live) => backUpSite(new Request("https://site.test"), context);
const askJobs = async () => {
  const response = await jobs(new Request("https://site.test/api/jobs"), live);
  return { status: response.status, body: await response.json() };
};

beforeEach(async () => {
  stopBlobs = await startBlobs();
  storage = await startVault(publicKey);
  vault = openVault(storage.settings);
  emails = [];
  Object.assign(process.env, storage.settings, { RESEND_API_KEY: "test" });
  mock.method(console, "log", () => {});

  const real = globalThis.fetch;
  mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== "https://api.resend.com/emails") return real(input, init);
    emails.push(JSON.parse(String(init!.body)));
    return new Response("{}");
  });
});

afterEach(async () => {
  mock.restoreAll();
  for (const name of [...Object.keys(storage.settings), "RESEND_API_KEY"]) delete process.env[name];
  await Promise.all([stopBlobs(), storage.stop()]);
});

async function fillSite() {
  await openStore("blog").setJSON("drafts/1", { title: "Señor 🚀", body: "A\nB" });
  await openStore("blog").set("images/a.webp", PICTURE.buffer, { metadata: { addedAt: 5 } });
  await openStore("blog").set("videos/v.mp4/0", PICTURE.buffer);
  await openStore("guestbook").setJSON("notes/1", { name: "Ada", message: "Hello" });
  await openStore("guestbook").set("deleted/2026-12-01T00:00:00.000Z/notes/2", "{}");
  await openStore("accounts").setJSON("people/owner", { name: "Me" });
}

const readLatest = async () => readSnapshot({ vault, privateKey }, (await listSnapshots(vault))[0]);
const keysIn = async () =>
  (await readLatest()).entries.map(({ store, key }) => `${store}/${key}`).sort();

/** Starts again with a site that has nothing in it. */
async function loseEverything() {
  await stopBlobs();
  stopBlobs = await startBlobs();
}

test("everything comes back exactly as it was, in an empty site", async () => {
  await fillSite();
  assert.deepEqual(await backUp({ vault, publicKey, now: NIGHT }), { left: 0 });
  await loseEverything();

  const { entries } = await readLatest();
  const source = { vault, privateKey, entries, openStore };
  assert.equal((await findDifferences(source)).length, 6); // so the check can tell
  assert.deepEqual(await restore(source), { restored: 6, kept: 0, missing: [] });
  assert.deepEqual(await findDifferences(source), []);
  const picture = await openStore("blog").getWithMetadata("images/a.webp", { type: "arrayBuffer" });
  assert.deepEqual(new Uint8Array(picture!.data), PICTURE);
  assert.deepEqual(picture!.metadata, { addedAt: 5 });
});

test("a store that's added later is included, and a preview's isn't", async () => {
  await openStore("something-new").set("a", "1");
  await openStore("blog-preview").set("drafts/1", "{}");
  await backUp({ vault, publicKey, now: NIGHT });
  assert.deepEqual(await keysIn(), ["something-new/a"]);
});

test("sign-ins, connections and scrambled addresses are never copied", async () => {
  await fillSite();
  for (const key of ["sessions/me/1", "invites/1", "used/1", "signing-secret"]) {
    await openStore("accounts").set(key, "secret");
  }
  await openStore("growth").set("search", "secret");
  await openStore("guestbook").set("daily/2026-12-24/salt", "secret");
  await openStore("blog").set("uploads/1/0", "unfinished");
  const me = {
    person: { id: "owner", name: "Me", role: "owner", passkeys: [] },
    askedAt: Date.now(),
  };
  process.env.GUESTBOOK_KEY = "only-used-in-these-tests";
  await openConnections(live).makeToken({ name: "Script", can: [], days: 30 }, me as unknown as Me);
  delete process.env.GUESTBOOK_KEY;
  await backUp({ vault, publicKey, now: NIGHT });
  const keys = await keysIn();
  assert.equal(keys.length, 6);
  assert.ok(keys.includes("accounts/people/owner"));
});

test("storage that never answers fails in time to email me", { timeout: 25_000 }, async () => {
  storage.state.isStuck = true;
  await assert.rejects(vault.list("snapshots/"), { name: "TimeoutError" });
});

test("what's stored can't be read without the private key, or after it's damaged", async () => {
  await fillSite();
  await backUp({ vault, publicKey, now: NIGHT });
  for (const [name, bytes] of storage.files) {
    assert.ok(bytes.toString("latin1").startsWith("age-encryption.org/v1"), name);
    assert.doesNotMatch(name, /drafts|images|videos|webp/);
  }

  const [takenAt] = await listSnapshots(vault);
  const stranger = await generateIdentity();
  await assert.rejects(readSnapshot({ vault, privateKey: stranger }, takenAt));

  const name = `snapshots/${takenAt}.age`;
  const whole = storage.files.get(name)!;
  storage.files.set(name, whole.subarray(0, -1));
  await assert.rejects(readSnapshot({ vault, privateKey }, takenAt), "a file that was cut short");
  const changed = Buffer.from(whole);
  changed[changed.length - 1] ^= 1;
  storage.files.set(name, changed);
  await assert.rejects(readSnapshot({ vault, privateKey }, takenAt), "a file that was changed");
});

test("a restore leaves what's there alone, unless it's told to replace it", async () => {
  await fillSite();
  await backUp({ vault, publicKey, now: NIGHT });
  await openStore("guestbook").setJSON("notes/1", { message: "Newer" });
  await openStore("guestbook").set("notes/after", "{}");
  await openStore("blog").delete("drafts/1");
  const source = { vault, privateKey, openStore, entries: (await readLatest()).entries };

  assert.deepEqual(await restore(source), { restored: 1, kept: 5, missing: [] });
  const note = () => openStore("guestbook").get("notes/1", { type: "json" });
  assert.equal((await note()).message, "Newer");

  await restore({ ...source, replace: true });
  assert.equal((await note()).message, "Hello");
  assert.equal(await openStore("guestbook").get("notes/after"), "{}");
});

test("a run that's out of time leaves pictures for the next, and nothing is copied twice", async () => {
  await fillSite();
  assert.deepEqual(await backUp({ vault, publicKey, now: NIGHT, until: 0 }), { left: 2 });
  assert.equal(storage.files.size, 1);
  const { entries } = await readLatest();
  await loseEverything();
  const early = await restore({ vault, privateKey, entries, openStore });
  assert.deepEqual(early.missing.sort(), ["blog/images/a.webp", "blog/videos/v.mp4/0"]);

  await loseEverything();
  await fillSite();
  const later = new Date("2026-12-24T04:10:00.000Z");
  assert.deepEqual(await backUp({ vault, publicKey, now: later }), { left: 0 });
  const names = [...storage.files.keys()];
  assert.equal(names.filter((name) => name.startsWith("snapshots/")).length, 1);
  const put = mock.method(vault, "put");
  assert.deepEqual(await backUp({ vault, publicKey, now: later }), { left: 0 });
  assert.equal(put.mock.callCount(), 0);
});

test("pictures are copied afresh each month, and any month's copy will do", async () => {
  await fillSite();
  await backUp({ vault, publicKey, now: new Date("2026-12-31T04:00:00.000Z") });
  const { entries } = await readLatest();
  await backUp({ vault, publicKey, now: new Date("2027-01-01T04:00:00.000Z") });
  const large = [...storage.files.keys()].filter((name) => name.startsWith("large/"));
  assert.equal(large.length, 4);

  for (const name of large) if (name.startsWith("large/2026-12/")) storage.files.delete(name);
  await loseEverything();
  assert.deepEqual((await restore({ vault, privateKey, entries, openStore })).missing, []);
});

test("an empty site is a failure, not a backup of nothing", async () => {
  await assert.rejects(backUp({ vault, publicKey, now: NIGHT }), /nothing to back up/);
  assert.equal(storage.files.size, 0);
});

test("the nightly function backs up the live site, and never a preview", async () => {
  await fillSite();
  await run(preview);
  assert.equal(storage.files.size, 0);
  await run();
  assert.equal(storage.files.size, 3);
  assert.equal(emails.length, 0);
});

test("a failure emails me once a day, says so to GitHub, and stops being late once it works", async () => {
  await fillSite();
  storage.state.isRefusing = true;
  await assert.rejects(run());
  await assert.rejects(run());
  assert.equal(emails.length, 1);
  assert.match(emails[0].subject, /back-up/);
  assert.doesNotMatch(JSON.stringify(emails), /AGE-SECRET|BACKUP_SECRET/);

  storage.state.isRefusing = false;
  await run();
  const { body } = await askJobs();
  assert.equal(body.jobs.find(({ job }: { job: string }) => job === "back-up").isLate, false);
});

test("settings that are half there, or gone, are a failure", async () => {
  await fillSite();
  delete process.env.BACKUP_BUCKET;
  await assert.rejects(run(), /missing or wrong: BACKUP_BUCKET\.$/);

  process.env.BACKUP_BUCKET = "backups";
  await run();
  for (const name of Object.keys(storage.settings)) delete process.env[name];
  await assert.rejects(run(), /settings are gone/);
});

test("without any settings, backups are off and nobody is told they're late", async () => {
  for (const name of Object.keys(storage.settings)) delete process.env[name];
  await run();
  const { body } = await askJobs();
  const backup = body.jobs.find(({ job }: { job: string }) => job === "back-up");
  assert.deepEqual(backup, { job: "back-up", workedAt: null, isOff: true, isLate: false });
});

test("a job that hasn't worked for more than a day is late, and the public isn't told why", async () => {
  const now = new Date().toISOString();
  const store = openStore("jobs");
  for (const job of JOBS) await store.setJSON(job, { workedAt: now });
  assert.equal((await askJobs()).status, 200);

  const old = new Date(Date.now() - 27 * 60 * 60 * 1000).toISOString();
  await store.setJSON("close-stats", { workedAt: old, problem: "private" });
  const { status, body } = await askJobs();
  assert.equal(status, 503);
  assert.doesNotMatch(JSON.stringify(body), /private/);

  await store.delete("close-stats");
  assert.equal((await askJobs()).status, 503); // one that never ran is late too
});

test("a job that stopped running emails me once a day, without waiting for GitHub", async () => {
  const watch = () => watchJobs(new Request("https://site.test"), live);
  const store = openStore("jobs");
  await watch();
  assert.equal(emails.length, 0); // a new site's jobs haven't been due yet

  const now = new Date().toISOString();
  for (const job of JOBS) await store.setJSON(job, { workedAt: now });
  await watch();
  assert.equal(emails.length, 0);

  const old = new Date(Date.now() - 27 * 60 * 60 * 1000).toISOString();
  await store.setJSON("back-up", { workedAt: old });
  await watch();
  await watch();
  assert.equal(emails.length, 1);
  assert.match(emails[0].subject, /back-up/);
  assert.equal((await askJobs()).status, 503); // telling me doesn't make it any less late

  await store.setJSON("back-up", { workedAt: old, emailedOn: old.slice(0, 10) });
  await watch();
  assert.equal(emails.length, 2); // and again the next day, until it works
});

test("an email that couldn't be sent about a stopped job is tried again", async () => {
  const old = new Date(Date.now() - 27 * 60 * 60 * 1000).toISOString();
  await openStore("jobs").setJSON("back-up", { workedAt: old });
  const watch = () => watchJobs(new Request("https://site.test"), live);
  delete process.env.RESEND_API_KEY;
  await assert.rejects(watch());
  process.env.RESEND_API_KEY = "test";
  await watch();
  assert.equal(emails.length, 1);
});
