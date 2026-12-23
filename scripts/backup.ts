/**
 * Looks after the site's backups, from my own computer. docs/backups.md has the steps.
 *
 *   npm run backup -- key                 makes the pair of keys that lock and unlock backups
 *   npm run backup -- list                shows what there is
 *   npm run backup -- check [when]        rehearses a restore here, without touching the site
 *   npm run backup -- restore [when]      puts back what the live site has lost
 *       --only <store>                    just that store, such as blog
 *       --replace                         writes over what's there now too
 *
 * "when" is a time that list shows, or the start of one, such as 2026-12-24. Without it, it's the newest.
 * Settings come from .env, which Git ignores: the five BACKUP_ ones that Netlify has, and for restore,
 * NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN. It asks for the private key, which belongs in no file here.
 */
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { getStore } from "@netlify/blobs";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import {
  findDifferences,
  listSnapshots,
  readSnapshot,
  restore,
} from "../netlify/lib/backup/restore.ts";
import { readSettings } from "../netlify/lib/backup/settings.ts";
import type { Snapshot } from "../netlify/lib/backup/snapshot.ts";
import { openVault, type Vault } from "../netlify/lib/backup/vault.ts";
import { SITE } from "../src/config.ts";
import { startBlobs } from "../tests/blobs.ts";

/** Something I can fix. Shown without the lines of code that led to it. */
class Problem extends Error {}

async function ask(question: string) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await terminal.question(question)).trim();
  } finally {
    terminal.close();
  }
}

function needed(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Problem(`Add ${name} to .env first.`);
  return value;
}

function vaultFromSettings() {
  const settings = readSettings();
  if (!settings) throw new Problem("Add the BACKUP_ settings to .env first.");
  return openVault(settings);
}

const askForKey = async () =>
  process.env.BACKUP_PRIVATE_KEY?.trim() || (await ask("Your private key: "));

async function pick(vault: Vault, when = "") {
  const found = (await listSnapshots(vault)).find((takenAt) => takenAt.startsWith(when));
  if (!found) throw new Problem(when ? `There's no backup from ${when}.` : "There are no backups.");
  return found;
}

function describe({ takenAt, entries }: Snapshot) {
  const counts = Map.groupBy(entries, ({ store }) => store);
  console.log(`Backup from ${takenAt}, with ${entries.length} entries:`);
  for (const [store, { length }] of counts) console.log(`  ${store}: ${length}`);
}

/**
 * The older kind of key. The newer one, made for quantum computers, is about 2,000 characters, and
 * Netlify gives a site's functions 4 KB for all of their settings. Backups are gone after 35 days.
 */
async function makeKey() {
  const privateKey = await generateX25519Identity();
  console.log(`Private key. Save it in your password manager, and a second copy somewhere else.
Without it, nobody can open the backups:

  ${privateKey}

Public key, for BACKUP_PUBLIC_KEY in Netlify:

  ${await identityToRecipient(privateKey)}`);
}

async function list() {
  const all = await listSnapshots(vaultFromSettings());
  console.log(all.join("\n") || "There are no backups yet.");
}

async function check(when?: string) {
  const vault = vaultFromSettings();
  const takenAt = await pick(vault, when);
  const privateKey = await askForKey();
  const started = Date.now();
  const snapshot = await readSnapshot({ vault, privateKey }, takenAt);
  describe(snapshot);

  const stop = await startBlobs();
  try {
    const source = { vault, privateKey, entries: snapshot.entries };
    const openStore = (name: string) => getStore({ name, consistency: "strong" });
    await restore({ ...source, openStore });
    const different = await findDifferences({ ...source, openStore });
    if (different.length) {
      throw new Problem(`These didn't come back as they were:\n  ${different.join("\n  ")}`);
    }
  } finally {
    await stop();
  }
  const seconds = Math.ceil((Date.now() - started) / 1000);
  console.log(`Every entry came back exactly as it was, in ${seconds} seconds.`);
}

async function restoreLive(when?: string, only?: string, replace = false) {
  const [siteID, token] = [needed("NETLIFY_SITE_ID"), needed("NETLIFY_AUTH_TOKEN")];
  const vault = vaultFromSettings();
  const takenAt = await pick(vault, when);
  const privateKey = await askForKey();
  const snapshot = await readSnapshot({ vault, privateKey }, takenAt);
  const entries = snapshot.entries.filter(({ store }) => !only || store === only);
  if (!entries.length) throw new Problem(`That backup has nothing in ${only}.`);
  describe({ ...snapshot, entries });

  const host = new URL(SITE).host;
  const what = replace ? "write over what's there now" : "put back only what's missing";
  if ((await ask(`This will ${what}. Type ${host} to go ahead: `)) !== host) {
    throw new Problem("Nothing was changed.");
  }
  const openStore = (name: string) => getStore({ name, siteID, token, consistency: "strong" });
  const done = await restore({ vault, privateKey, entries, openStore, replace });
  console.log(`Put back ${done.restored}, and left ${done.kept} as they were.`);
  if (done.missing.length) {
    throw new Problem(`These had no copy to put back:\n  ${done.missing.join("\n  ")}`);
  }
}

async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { only: { type: "string" }, replace: { type: "boolean" } },
  });
  const [command, when] = positionals;
  if (command === "key") return makeKey();
  if (command === "list") return list();
  if (command === "check") return check(when);
  if (command === "restore") return restoreLive(when, values.only, values.replace);
  throw new Problem("Use key, list, check or restore. The top of scripts/backup.ts explains them.");
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Problem ? error.message : error);
  process.exitCode = 1;
}
