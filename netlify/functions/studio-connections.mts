/**
 * The apps that can act for people here. Everyone sees and disconnects their own, and I can
 * disconnect anyone's.
 *
 *   GET    /api/studio/connections        list them
 *   GET    /api/studio/connections/app    ?client_id= &redirect_uri=, says which app is asking
 *   POST   /api/studio/connections        allow an app. Returns where to go next
 *   POST   /api/studio/connections/token  { name, can, days }, makes an access token
 *   DELETE /api/studio/connections/:id    disconnect one
 */
import type { Config, Context } from "@netlify/functions";
import { type Right, rightsOf } from "../lib/accounts/accounts.ts";
import { record } from "../lib/accounts/activity.ts";
import { findApp } from "../lib/accounts/apps.ts";
import type { Me } from "../lib/accounts/auth.ts";
import {
  approve,
  ConnectRequest,
  openConnections,
  TokenRequest,
} from "../lib/accounts/connections.ts";
import { warnMe } from "../lib/accounts/passkeys.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { mustBeFresh, signedInOnly } from "../lib/accounts/studio.ts";

export const config: Config = {
  path: ["/api/studio/connections", "/api/studio/connections/:id"],
};

/** Reads like "read and draft" or "read, draft, publish and moderate". */
const list = new Intl.ListFormat("en-GB");
const power = (can: Right[]) => list.format(["read", ...can]);

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  const connections = openConnections(context);
  const { person } = me;
  const { id } = context.params;
  const { origin, searchParams } = new URL(request.url);

  switch ([request.method, id].filter(Boolean).join(" ")) {
    case "GET":
      return reply({ connections: await connections.list(person.id) });

    case "GET app": {
      const redirect = searchParams.get("redirect_uri") ?? "";
      const app = await findApp(searchParams.get("client_id") ?? undefined, redirect);
      const { host, protocol } = new URL(redirect);
      return reply({
        app: app.name,
        isClaude: app.isClaude,
        host,
        isLocal: protocol === "http:",
        rights: rightsOf(person),
      });
    }

    case "POST": {
      const asked = ConnectRequest.parse(await request.json());
      mustBeFresh(me);
      const { url, app, can } = await approve(asked, me, origin, context);
      await record(context, { who: person.name, did: `let ${app} ${power(can)}` });
      return reply({ url });
    }

    case "POST token": {
      const asked = TokenRequest.parse(await request.json());
      mustBeFresh(me);
      const { token, can } = await connections.makeToken(asked, me);
      const did = `made the access token “${asked.name}” to ${power(can)}`;
      await record(context, { who: person.name, did });
      await warnMe(`${person.name} ${did}. It works for ${asked.days} days.`, context);
      return reply({ token }, 201);
    }
  }

  if (request.method === "DELETE" && id) {
    const found = await connections.get(id);
    if (!found || (found.person !== person.id && person.role !== "owner")) {
      return fail(404, "That's already disconnected.");
    }
    await connections.remove(id);
    await record(context, {
      who: person.name,
      did: `${found.token ? "deleted the access token" : "disconnected"} ${found.app}`,
    });
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});
