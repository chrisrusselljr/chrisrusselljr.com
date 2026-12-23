/**
 * Readers who said I can remember them. Only for me.
 *
 *   GET    /api/studio/readers          everyone, most recent first
 *   GET    /api/studio/readers?id=…     one person's history, and what they wrote if they linked Google
 *   DELETE /api/studio/readers          { id }    delete it, and every address they gave me
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import type { Me } from "../lib/accounts/auth.ts";
import { forgetEverything, listWritten, openRemembered } from "../lib/stats/remembered.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { mustBeOwner, signedInOnly } from "../lib/accounts/studio.ts";

export const config: Config = { path: "/api/studio/readers" };

const Reader = z.object({ id: z.uuid() });
const GONE = "That reader isn't here. They may have asked to be forgotten.";

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  mustBeOwner(me); // the notice says only I can see it
  if (request.method === "GET") {
    const query = new URL(request.url).searchParams;
    const remembered = openRemembered(context);
    if (!query.has("id")) return reply({ readers: await remembered.list() });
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
