/**
 * Keeps an eye on what runs by itself. A job that fails emails me, and each one notes when it last
 * worked, so that GitHub can ask every morning (.github/workflows/watch.yml) and notice one that
 * never ran at all. A job can't report that itself.
 *
 *   <job>    how its last runs went, in the "jobs" store
 */
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { isBackupOn } from "./backup/settings.ts";
import { isLive } from "./accounts/auth.ts";
import { emailMe } from "./email.ts";

/** Every scheduled function, by its file's name. Each runs at least once a day. */
export const JOBS = ["close-stats", "collect-growth", "collect-comments", "back-up"] as const;
export type Job = (typeof JOBS)[number];

/** A day, and time for a slow start. */
const LATE_AFTER_HOURS = 26;
const HOUR = 60 * 60 * 1000;

interface Runs {
  workedAt?: string;
  failedAt?: string;
  problem?: string;
  /** The last day I was emailed about it. */
  emailedOn?: string;
}

type Site = Pick<Context, "deploy">;

/** Previews get their own store, so trying a job there never hides that the live one is late. */
const openJobs = (site: Site) =>
  getStore({ name: isLive(site) ? "jobs" : "jobs-preview", consistency: "strong" });

const read = async (site: Site, job: Job): Promise<Runs> =>
  (await openJobs(site).get(job, { type: "json" })) ?? {};

/**
 * Runs a job, and notes how it went. One that has more to do in its next run returns "unfinished",
 * which counts neither as working nor as failing. If it never finishes, it ends up late.
 */
export async function runJob(
  job: Job,
  context: Context,
  work: () => Promise<void | "unfinished">,
): Promise<void> {
  try {
    if ((await work()) === "unfinished") return;
  } catch (error) {
    await noteFailure(job, context, error).catch((second) => console.error(second));
    throw error; // so that Netlify's log shows it as failed too
  }
  const { emailedOn } = await read(context, job);
  await openJobs(context).setJSON(job, { workedAt: new Date().toISOString(), emailedOn });
}

async function noteFailure(job: Job, context: Context, error: unknown) {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const problem = error instanceof Error ? error.message : String(error);
  const before = await read(context, job);
  const failed: Runs = { ...before, failedAt: now, problem };
  await openJobs(context).setJSON(job, failed);
  if (before.emailedOn === today) return;

  await emailMe(
    {
      subject: `A scheduled job failed: ${job}`,
      text: [
        `What went wrong: ${problem}`,
        `It last worked: ${before.workedAt ?? "never"}`,
        "It tries again at its next scheduled time. If it keeps failing, its log is in Netlify under Functions.",
      ].join("\n\n"),
    },
    context,
  );
  // Only once it's sent, so that a failed email is tried again.
  await openJobs(context).setJSON(job, { ...failed, emailedOn: today });
}

/** Whether each job has worked lately. Anyone may see this, so it never says what went wrong. */
export async function checkJobs(site: Site) {
  const jobs = await Promise.all(
    JOBS.map(async (job) => {
      const { workedAt } = await read(site, job);
      // Once backups have worked, losing their settings is a problem and not a choice.
      const isOff = job === "back-up" && !workedAt && !isBackupOn();
      const isLate = !isOff && !(Date.now() - Date.parse(workedAt ?? "") < LATE_AFTER_HOURS * HOUR);
      return { job, workedAt: workedAt ?? null, isOff, isLate };
    }),
  );
  return { ok: !jobs.some(({ isLate }) => isLate), jobs };
}

export const hasWorked = async (site: Site, job: Job) => Boolean((await read(site, job)).workedAt);
