/** GET /api/jobs says whether everything that runs by itself has. GitHub asks every morning. */
import type { Config, Context } from "@netlify/functions";
import { reply } from "../lib/http/reply.ts";
import { checkJobs } from "../lib/jobs.ts";

export const config: Config = { path: "/api/jobs", method: "GET" };

export default async function jobs(_request: Request, context: Context) {
  const report = await checkJobs(context);
  return reply(report, report.ok ? 200 : 503);
}
