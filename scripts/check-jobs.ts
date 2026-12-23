/**
 * Asks the live site whether everything that runs by itself has, and fails if not. GitHub runs this
 * every morning (.github/workflows/watch.yml), so it still notices when Netlify's own schedule stops.
 */
import { z } from "zod";
import { SITE } from "../src/config.ts";

const TRIES = 3;
const WAIT = 20_000;

const Report = z.object({
  jobs: z.array(
    z.object({ job: z.string(), workedAt: z.string().nullable(), isLate: z.boolean() }),
  ),
});

/** Null when the site doesn't give a proper answer. */
async function ask() {
  try {
    const response = await fetch(`${SITE}/api/jobs`, { signal: AbortSignal.timeout(15_000) });
    return Report.parse(await response.json()); // it answers 503 when something is late
  } catch (error) {
    console.error(error);
    return null;
  }
}

let report = await ask();
for (let tries = 1; !report && tries < TRIES; tries++) {
  await new Promise((resolve) => setTimeout(resolve, WAIT));
  report = await ask();
}

const late = report?.jobs.filter(({ isLate }) => isLate) ?? [];
if (!report) {
  console.log(`${SITE} didn't say how its scheduled jobs are doing. It may be down.`);
} else if (late.length) {
  console.log("These scheduled jobs haven't worked for more than a day:\n");
  for (const { job, workedAt } of late)
    console.log(`- ${job}, last worked: ${workedAt ?? "never"}`);
} else {
  console.log("Every scheduled job has worked in the last day.");
}
if (!report || late.length) {
  console.log("\ndocs/runbook.md says what to do.");
  process.exitCode = 1;
}
