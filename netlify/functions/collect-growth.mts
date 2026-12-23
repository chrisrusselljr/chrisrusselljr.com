/** Four times a day, saves the numbers that other services have. The last one each day stays. */
import type { Config, Context } from "@netlify/functions";
import { collect } from "../lib/growth/collect.ts";

export const config: Config = { schedule: "50 5,11,17,23 * * *" }; // the last is just before midnight UTC

export default async function collectGrowth(_request: Request, context: Context) {
  await collect(context);
}
