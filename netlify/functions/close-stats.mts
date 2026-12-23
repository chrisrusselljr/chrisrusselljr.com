/**
 * Every night, turns finished days into totals, and deletes page views, used-up daily limits,
 * sign-ins that have ended, videos that nobody finished uploading, what was thrown away 30 days ago,
 * and what I remember about readers after a year.
 */
import type { Config, Context } from "@netlify/functions";
import { openAccounts } from "../lib/accounts/accounts.ts";
import { runJob } from "../lib/jobs.ts";
import { openStudio } from "../lib/posts/posts.ts";
import { clearOldUploads } from "../lib/posts/videos.ts";
import { openRemembered } from "../lib/stats/remembered.ts";
import { openStats } from "../lib/stats/stats.ts";
import { openGuestbook } from "../lib/visitors/guestbook.ts";
import { openReplies } from "../lib/visitors/replies.ts";

export const config: Config = { schedule: "20 3 * * *" }; // 3:20 AM UTC

export default async function closeStats(_request: Request, context: Context) {
  await runJob("close-stats", context, async () => {
    // Each one gets to finish, because a failure in one is no reason to keep what another deletes.
    const results = await Promise.allSettled([
      openStats(context).closeDays(),
      openReplies(context).clearOldDays(),
      openGuestbook(context).clearOldDays(),
      openAccounts(context).clearOld(),
      openRemembered(context).clearOldDays(),
      openRemembered(context).clearOld(),
      openStudio(context, "").emptyTrash(),
      clearOldUploads(context),
      openReplies(context).emptyTrash(),
      openGuestbook(context).emptyTrash(),
    ]);
    const problems = results.flatMap((result) =>
      result.status === "rejected" ? [String(result.reason?.message ?? result.reason)] : [],
    );
    if (problems.length) throw new Error(problems.join(" "));
  });
}
