/** Every night, turns finished days into totals and deletes the separate page views. */
import type { Config, Context } from "@netlify/functions";
import { openStats } from "../lib/stats.ts";

export const config: Config = { schedule: "20 3 * * *" }; // 3:20 AM UTC

export default async function closeStats(_request: Request, context: Context) {
  await openStats(context).closeDays();
}
