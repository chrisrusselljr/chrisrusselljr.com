/** Four times a day, opens the public pages so that no visitor waits for one. */
import type { Config, Context } from "@netlify/functions";
import { SITE } from "../../src/config.ts";
import { keepReady } from "../lib/http/keep-ready.ts";
import { runJob } from "../lib/jobs.ts";

export const config: Config = { schedule: "35 1,7,13,19 * * *" };

export default async function keepPagesReady(_request: Request, context: Context) {
  await runJob("keep-ready", context, () => keepReady(SITE));
}
