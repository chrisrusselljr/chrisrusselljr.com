/**
 * Every night, turns finished days into totals, and deletes page views, used-up daily limits and
 * what was thrown away 30 days ago.
 */
import type { Config, Context } from "@netlify/functions";
import { openStudio } from "../lib/posts.ts";
import { openReplies } from "../lib/replies.ts";
import { openStats } from "../lib/stats.ts";
import { openStore } from "../lib/store.ts";

export const config: Config = { schedule: "20 3 * * *" }; // 3:20 AM UTC

export default async function closeStats(_request: Request, context: Context) {
  await Promise.all([
    openStats(context).closeDays(),
    openReplies(context).clearOldDays(),
    openStore(context).clearOldDays(),
    openStudio(context, "Chris").emptyTrash(),
    openReplies(context).emptyTrash(),
    openStore(context).emptyTrash(),
  ]);
}
