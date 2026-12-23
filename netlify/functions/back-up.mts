/**
 * Every night, copies the site's data to another company's storage, locked with a key that isn't
 * here. It runs six times, because each run gets 30 seconds. Once a night's backup is complete, the
 * runs after it find nothing to do.
 */
import type { Config, Context } from "@netlify/functions";
import { backUp } from "../lib/backup/backup.ts";
import { isBackupOn, readSettings } from "../lib/backup/settings.ts";
import { openVault } from "../lib/backup/vault.ts";
import { hasWorked, runJob } from "../lib/jobs.ts";
import { isLive } from "../lib/storage/store.ts";

// From 4:00 to 4:50 AM UTC, after close-stats.mts has added up the day and deleted its page views.
export const config: Config = { schedule: "*/10 4 * * *" };

/** Leaves ten seconds for the copies that have already started. */
const TIME_FOR_COPIES = 20_000;

export default async function backUpSite(_request: Request, context: Context) {
  const until = Date.now() + TIME_FOR_COPIES;
  if (!isLive(context)) return; // a preview can reach the live data, but has no business copying it

  if (!isBackupOn() && !(await hasWorked(context, "back-up"))) return; // never set up
  await runJob("back-up", context, async () => {
    const settings = readSettings();
    if (!settings) throw new Error("The backup settings are gone from Netlify.");
    const vault = openVault(settings);
    const { left } = await backUp({ vault, publicKey: settings.BACKUP_PUBLIC_KEY, until });
    console.log(left ? `${left} pictures or parts of videos are left.` : "Today's backup is done.");
    if (left) return "unfinished";
  });
}
