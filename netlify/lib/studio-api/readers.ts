/**
 * Readers who said I can remember them. Only for me.
 *
 *   GET    /api/studio/readers          everyone, most recent first, and how many come back
 *   GET    /api/studio/readers?id=…     one person's history, and what they wrote if they linked Google
 *   DELETE /api/studio/readers          { id }    delete it, and every address they gave me
 */
import type { Context } from "@netlify/functions";
import { z } from "zod";
import type { Me } from "../accounts/auth.ts";
import { forgetEverything, listWritten, openRemembered } from "../stats/remembered.ts";
import { daysAgo } from "../days.ts";
import { describeReturns, WEEKS } from "../growth/report.ts";
import { fail, reply } from "../http/reply.ts";
import { mustBeOwner, signedInOnly } from "../accounts/studio.ts";

const Reader = z.object({ id: z.uuid() });
const GONE = "That reader isn't here. They may have asked to be forgotten.";

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  mustBeOwner(me); // the notice says only I can see it
  if (request.method === "GET") {
    const query = new URL(request.url).searchParams;
    const remembered = openRemembered(context);
    if (!query.has("id")) {
      const [readers, days] = await Promise.all([remembered.list(), remembered.listDays()]);
      return reply({ readers, returns: describeReturns(days, daysAgo(WEEKS * 7 - 1)) });
    }
    const history = await remembered.fullHistory(Reader.parse(Object.fromEntries(query)).id);
    if (!history) return fail(404, GONE);
    const { account } = history;
    return reply({ ...history, wrote: account ? await listWritten(account.account, context) : [] });
  }
  if (request.method === "DELETE") {
    const { id } = Reader.parse(await request.json());
    return (await forgetEverything(id, context)) ? reply({ ok: true }) : fail(404, GONE);
  }
  return fail(405, "Not allowed.");
});
