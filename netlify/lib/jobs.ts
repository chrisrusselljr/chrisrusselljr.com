/**
 * Keeps an eye on what runs by itself. A job that fails emails me, and each one notes when it last
 * worked. A job can't report that it never ran, so watch-jobs.mts looks every hour, and GitHub asks
 * every day (.github/workflows/watch.yml) in case nothing on Netlify runs.
 *
 *   <job>    how its last runs went, in the "jobs" store
 */
import { isBackupOn } from "./backup/settings.ts";
import { emailMe } from "./email.ts";
import { openStore, type Site } from "./storage/store.ts";

/** Every scheduled function but watch-jobs, by its file's name. Each runs at least once a day. */
export const JOBS = [
  "close-stats",
  "collect-growth",
  "collect-comments",
  "back-up",
  "keep-ready",
] as const;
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

/** Previews get their own store, so trying a job there never hides that the live one is late. */
const openJobs = (site: Site) => openStore(site, "jobs");

const read = async (site: Site, job: Job): Promise<Runs> =>
  (await openJobs(site).get(job, { type: "json" })) ?? {};

/**
 * Runs a job, and notes how it went. One that has more to do in its next run returns "unfinished",
 * which counts neither as working nor as failing. If it never finishes, it ends up late.
 */
export async function runJob(
  job: Job,
  site: Site,
  work: () => Promise<void | "unfinished">,
): Promise<void> {
  try {
    if ((await work()) === "unfinished") return;
  } catch (error) {
    await noteFailure(job, site, error).catch((second) => console.error(second));
    throw error; // so that Netlify's log shows it as failed too
  }
  const { emailedOn } = await read(site, job);
  await openJobs(site).setJSON(job, { workedAt: new Date().toISOString(), emailedOn });
}

async function noteFailure(job: Job, site: Site, error: unknown) {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const problem = error instanceof Error ? error.message : String(error);
  const before = await read(site, job);
  const failed: Runs = { ...before, failedAt: now, problem };
  await openJobs(site).setJSON(job, failed);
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
    site,
  );
  // Only once it's sent, so that a failed email is tried again.
  await openJobs(site).setJSON(job, { ...failed, emailedOn: today });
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

/** Emails me about the jobs that stopped running, at most once a day for each. */
export async function reportLateJobs(site: Site): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const { jobs } = await checkJobs(site);
  const late: { job: Job; before: Runs }[] = [];
  for (const { job, isLate } of jobs) {
    const before = await read(site, job);
    // One that never worked may be new, and not due yet. GitHub's check still reports it.
    if (isLate && before.workedAt && before.emailedOn !== today) late.push({ job, before });
  }
  if (!late.length) return;

  await emailMe(
    {
      subject: `A scheduled job stopped: ${late.map(({ job }) => job).join(", ")}`,
      text: [
        "These haven't worked for more than a day:",
        late.map(({ job, before }) => `- ${job}, last worked: ${before.workedAt}`).join("\n"),
        "docs/runbook.md says what to do.",
      ].join("\n\n"),
    },
    site,
  );
  // Only once it's sent, so that a failed email is tried again.
  for (const { job, before } of late)
    await openJobs(site).setJSON(job, { ...before, emailedOn: today });
}

export const hasWorked = async (site: Site, job: Job) => Boolean((await read(site, job)).workedAt);
