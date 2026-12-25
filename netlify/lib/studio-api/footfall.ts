/**
 *   POST /api/studio/footfall    makes a link that signs me in to Footfall, once, within two minutes
 */
import { mustBeOwner, signedInOnly } from "../accounts/studio.ts";
import { fail, reply } from "../http/reply.ts";
import { askFootfall } from "../stats/footfall.ts";

export default signedInOnly(async (request, _context, me) => {
  if (request.method !== "POST") return fail(405, "Not allowed.");
  mustBeOwner(me);
  return reply(await askFootfall<{ url: string }>("/api/door", {}));
});
