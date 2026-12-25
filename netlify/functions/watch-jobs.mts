/**
 * Every hour, emails me about any other job that has stopped running. GitHub asks too, in case
 * Netlify's whole schedule stops, but it can be hours late.
 */
import type { Config, Context } from "@netlify/functions";
import { reportLateJobs } from "../lib/jobs.ts";

export const config: Config = { schedule: "5 * * * *" };

export default async function watchJobs(_request: Request, context: Context) {
  await reportLateJobs(context);
}
