/**
 *   POST /api/studio/footfall    makes a link that signs me in to Footfall, once, within two minutes
 */
import type { Config } from "@netlify/functions";
import { mustBeOwner, signedInOnly } from "../lib/accounts/studio.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { askFootfall } from "../lib/stats/footfall.ts";

export const config: Config = { path: "/api/studio/footfall" };

export default signedInOnly(async (request, _context, me) => {
  if (request.method !== "POST") return fail(405, "Not allowed.");
  mustBeOwner(me);
  return reply(await askFootfall<{ url: string }>("/api/door", {}));
});
