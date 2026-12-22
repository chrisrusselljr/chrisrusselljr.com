/**
 * The copies of Claude I've connected.
 *
 *   GET    /api/studio/connections        list them
 *   POST   /api/studio/connections        allow a new one. Returns where to go next
 *   DELETE /api/studio/connections/:id    disconnect one
 */
import type { Config, Context } from "@netlify/functions";
import { approve, ConnectRequest, openConnections } from "../lib/connections.ts";
import { fail, reply } from "../lib/reply.ts";
import { ownerOnly } from "../lib/studio.ts";

export const config: Config = {
  path: ["/api/studio/connections", "/api/studio/connections/:id"],
};

export default ownerOnly(async (request: Request, context: Context) => {
  const connections = openConnections(context);
  const { id } = context.params;

  if (request.method === "GET" && !id) return reply({ connections: await connections.list() });
  if (request.method === "POST" && !id) {
    return reply({ url: approve(ConnectRequest.parse(await request.json()), context) });
  }
  if (request.method === "DELETE" && id) {
    await connections.remove(id);
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});
