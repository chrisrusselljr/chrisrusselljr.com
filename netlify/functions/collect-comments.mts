/** Every hour, looks for new comments about my projects in other places. */
import type { Config, Context } from "@netlify/functions";
import { collectComments } from "../lib/comments/collect.ts";
import { runJob } from "../lib/jobs.ts";

export const config: Config = { schedule: "20 * * * *" };

export default async function collectEveryHour(_request: Request, context: Context) {
  await runJob("collect-comments", context, () => collectComments(context));
}
