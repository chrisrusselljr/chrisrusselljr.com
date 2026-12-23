/**
 * The parts of connecting that apps talk to directly. lib/accounts/connections.ts explains the steps.
 *
 *   GET  /.well-known/oauth-protected-resource      where to sign in
 *   GET  /.well-known/oauth-authorization-server    how to sign in
 *   POST /oauth/register                            Claude introduces itself, the older way
 *   POST /oauth/token                               an app collects or renews its tokens
 */
import type { Config, Context } from "@netlify/functions";
import { ownerKey } from "../lib/accounts/auth.ts";
import { readJson, readText } from "../lib/http/body.ts";
import { isClaude } from "../lib/accounts/apps.ts";
import { openConnections, SCOPES } from "../lib/accounts/connections.ts";
import { reply } from "../lib/http/reply.ts";

const MAX_LENGTH = 20_000;

export const config: Config = {
  path: [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server",
    "/oauth/register",
    "/oauth/token",
  ],
};

export default async function oauth(request: Request, context: Context): Promise<Response> {
  const { origin, pathname } = new URL(request.url);

  switch (`${request.method} ${pathname}`) {
    case "GET /.well-known/oauth-protected-resource":
    case "GET /.well-known/oauth-protected-resource/mcp":
      return reply({
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        scopes_supported: SCOPES,
        bearer_methods_supported: ["header"],
      });

    case "GET /.well-known/oauth-authorization-server":
      return reply({
        issuer: origin,
        authorization_endpoint: `${origin}/studio/connect/`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        scopes_supported: SCOPES,
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
      });

    // Nothing is stored. Only Claude's own addresses are allowed this way, so there's nothing
    // about the app asking that needs remembering. Others say who they are with lib/accounts/apps.ts.
    case "POST /oauth/register": {
      const body = await readJson(request, MAX_LENGTH);
      const addresses: unknown = body?.redirect_uris;
      const known =
        Array.isArray(addresses) &&
        addresses.length > 0 &&
        addresses.every((address) => typeof address === "string" && isClaude(address));
      if (!known) return reply({ error: "invalid_redirect_uri" }, 400);
      return reply(
        {
          client_id: "claude",
          client_name: "Claude",
          redirect_uris: addresses,
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
        201,
      );
    }

    case "POST /oauth/token": {
      const form = new URLSearchParams((await readText(request, MAX_LENGTH)) ?? "");
      const connections = openConnections(context);
      const grant = form.get("grant_type");
      if (grant !== "authorization_code" && grant !== "refresh_token") {
        return reply({ error: "unsupported_grant_type" }, 400);
      }
      const tokens =
        ownerKey() &&
        (grant === "refresh_token"
          ? await connections.renew(form)
          : await connections.start(form, origin));
      return tokens ? reply(tokens) : reply({ error: "invalid_grant" }, 400);
    }

    default:
      return reply({ error: "not_found" }, 404);
  }
}
