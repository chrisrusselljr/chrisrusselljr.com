/**
 * My launches, and how they did. Only for me.
 *
 *   GET    /api/studio/launches
 *   POST   /api/studio/launches    { id?, project, day, places }    plans one, or changes it
 *   PUT    /api/studio/launches    { launch, place, … }            changes what I'll post at one place
 *   DELETE /api/studio/launches    { id }                           forgets one. The site's counts stay
 */
import type { Config, Context } from "@netlify/functions";
import type { Me } from "../lib/accounts/auth.ts";
import { mustBeOwner, signedInOnly } from "../lib/accounts/studio.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { openLaunches, Plan, Preparation, Removal } from "../lib/launches/launches.ts";
import { describeLaunches } from "../lib/launches/report.ts";

export const config: Config = { path: "/api/studio/launches" };

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  mustBeOwner(me);
  if (request.method === "GET") return reply(await describeLaunches(context));
  const launches = openLaunches(context);
  if (request.method === "POST") {
    return reply({ id: await launches.save(Plan.parse(await request.json())) });
  }
  if (request.method === "PUT") {
    return reply({ savedAt: await launches.prepare(Preparation.parse(await request.json())) });
  }
  if (request.method === "DELETE") {
    await launches.remove(Removal.parse(await request.json()).id);
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});
