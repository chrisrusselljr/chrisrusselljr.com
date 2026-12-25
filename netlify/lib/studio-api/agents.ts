/**
 * What each AI agent did here. Anyone who can sign in can see it.
 *
 *   GET /api/studio/agents?days=30&agent=…    one agent's history. The numbers in
 *                                             /api/studio/stats list the agents
 *   DELETE /api/studio/agents   { agent }     deletes its history. Only for me
 */
import type { Context } from "@netlify/functions";
import { AgentRequest, agentHistory, forgetAgent } from "../agents/history.ts";
import type { Me } from "../accounts/auth.ts";
import { fail, reply } from "../http/reply.ts";
import { mustBeOwner, signedInOnly } from "../accounts/studio.ts";

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  if (request.method === "DELETE") {
    mustBeOwner(me);
    const { agent } = AgentRequest.parse(await request.json());
    await forgetAgent(context, agent);
    return reply({ ok: true });
  }
  if (request.method !== "GET") return fail(405, "Not allowed.");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const { days, agent } = AgentRequest.parse(query);
  const history = await agentHistory(context, days, agent);
  return history ? reply(history) : fail(404, "That agent hasn't been here in this time.");
});
