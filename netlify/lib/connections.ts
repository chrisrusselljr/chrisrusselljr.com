/**
 * Lets an app, like Claude, act for someone who can sign in, using OAuth:
 *   1. The app sends them to /studio/connect/, where they sign in and allow it.
 *   2. They're sent back to the app with a one-minute code.
 *   3. The app trades the code for tokens. The code only works for whoever started step 1.
 *
 * Each connection is one entry in Netlify Blobs. Deleting it cuts the app off right away. An app
 * can never do more than its person can, even if their role changes later.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { openAccounts, type Person, type Right, RIGHTS, rightsOf } from "./accounts.ts";
import { type App, findApp } from "./apps.ts";
import { bearer, seal, unseal, whoIs } from "./auth.ts";
import { openBlobs } from "./posts.ts";
import { Refused } from "./studio.ts";

const CODE_SECONDS = 60;
const ACCESS_SECONDS = 60 * 60;
const REFRESH_SECONDS = 90 * 24 * 60 * 60;

/** What an app can be allowed to do, in OAuth's words. Reading, drafts included, always comes with it. */
export const SCOPES = ["read", ...RIGHTS];

export interface Connection {
  id: string;
  /** Whose it is, by id. */
  person: string;
  app: string;
  can: Right[];
  createdAt: string;
  /** The app's own id, if it has one. */
  client?: string | null;
  /** The latest refresh token, and the one before in case the app missed the reply. */
  refresh: string[];
}

/** An app that's asking for something, and who it's asking for. */
export interface Caller {
  person: Person;
  app: string;
  can: Right[];
}

const Can = z.array(z.enum(RIGHTS)).max(RIGHTS.length);

/** An app never gets more than its person has. */
const within = (can: Right[], person: Person) =>
  rightsOf(person).filter((right) => can.includes(right));

/** What an app asks for when it sends someone to the connect page. */
export const ConnectRequest = z.object({
  response_type: z.literal("code"),
  client_id: z.string().max(500).optional(),
  redirect_uri: z.string().max(1000),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().optional(),
  resource: z.string().optional(),
  can: Can,
});
type ConnectRequest = z.infer<typeof ConnectRequest>;

interface Code {
  id: string;
  person: string;
  app: string;
  client: string | null;
  redirectUri: string;
  challenge: string;
  can: Right[];
}

/** A token is only for this site's MCP server, so an app that wants another gets nothing. */
const isForUs = (resource: string | null | undefined, origin: string) =>
  !resource || resource.replace(/\/$/, "") === `${origin}/mcp`;

/** Where to send someone once they've said yes, and which app they allowed. */
export async function approve(
  asked: ConnectRequest,
  person: Person,
  origin: string,
  context: Context,
) {
  if (!isForUs(asked.resource, origin)) throw new Refused(400, "That app wants another site.");
  const app: App = await findApp(asked.client_id, asked.redirect_uri);
  const code: Code = {
    id: randomUUID(),
    person: person.id,
    app: app.name,
    client: app.id,
    redirectUri: asked.redirect_uri,
    challenge: asked.code_challenge,
    can: within(asked.can, person),
  };
  const url = new URL(asked.redirect_uri);
  url.searchParams.set("code", seal("code", code, CODE_SECONDS, context));
  if (asked.state) url.searchParams.set("state", asked.state);
  url.searchParams.set("iss", origin); // so an app can tell which site answered
  return { url: url.href, app: app.name, can: code.can };
}

export function openConnections(context: Context) {
  const blobs = openBlobs(context);
  const key = (id: string) => `connections/${id}`;
  const read = (id: string): Promise<Connection | null> => blobs.get(key(id), { type: "json" });

  function tokens({ id, can }: Connection, refresh: string) {
    return {
      token_type: "Bearer",
      access_token: seal("access", { id }, ACCESS_SECONDS, context),
      expires_in: ACCESS_SECONDS,
      refresh_token: seal("refresh", { id, refresh }, REFRESH_SECONDS, context),
      scope: ["read", ...can].join(" "),
    };
  }

  return {
    /** Trades a code for tokens, or returns null if anything about it is wrong. */
    async start(form: URLSearchParams, origin: string) {
      const code = unseal<Code>("code", form.get("code"), context);
      const proof = createHash("sha256").update(form.get("code_verifier") ?? "");
      if (!code || form.get("redirect_uri") !== code.redirectUri) return null;
      if (code.client && form.get("client_id") !== code.client) return null;
      if (!isForUs(form.get("resource"), origin)) return null;
      if (proof.digest("base64url") !== code.challenge) return null;

      const refresh = randomUUID();
      const connection: Connection = {
        id: code.id,
        person: code.person,
        app: code.app,
        client: code.client,
        can: code.can,
        createdAt: new Date().toISOString(),
        refresh: [refresh],
      };
      // The connection takes the code's id, so using a code twice fails here.
      const { modified } = await blobs.setJSON(key(code.id), connection, { onlyIfNew: true });
      return modified ? tokens(connection, refresh) : null;
    },

    /** Trades a refresh token for new tokens, or returns null if it's no longer valid. */
    async renew(form: URLSearchParams) {
      const given = unseal<{ id: string; refresh: string }>(
        "refresh",
        form.get("refresh_token"),
        context,
      );
      if (!given) return null;
      const entry = await blobs.getWithMetadata(key(given.id), { type: "json" });
      const connection: Connection | undefined = entry?.data;
      if (!connection?.refresh.includes(given.refresh)) return null;
      if (connection.client && form.get("client_id") !== connection.client) return null;
      if (!(await openAccounts(context).get(connection.person))) return null;

      const refresh = randomUUID();
      const next = { ...connection, refresh: [refresh, given.refresh] };
      const { modified } = await blobs.setJSON(key(given.id), next, { onlyIfMatch: entry!.etag! });
      return modified ? tokens(next, refresh) : null;
    },

    /** Who a request is acting for, or null if it isn't allowed in. */
    async find(request: Request): Promise<Caller | null> {
      const access = unseal<{ id: string }>("access", bearer(request), context);
      const connection = access && (await read(access.id));
      const person = connection && (await openAccounts(context).get(connection.person));
      if (!person) return null;
      const { app } = connection;
      return { person, app, can: within(connection.can, person) };
    },

    /** Everything connected, or one person's. Newest first, and without anything secret. */
    async list(person?: string) {
      const { blobs: entries } = await blobs.list({ prefix: "connections/" });
      const all = await Promise.all(
        entries.map(({ key }): Promise<Connection | null> => blobs.get(key, { type: "json" })),
      );
      return all
        .filter((connection) => connection !== null)
        .filter((connection) => connection.person) // made before people had accounts, so it's over
        .filter((connection) => !person || connection.person === person)
        .map(({ id, person, app, can, createdAt }) => {
          return { id, person, app, can, createdAt };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    get: read,

    async remove(id: string) {
      await blobs.delete(key(id));
    },
  };
}

/** Whether a request may see drafts: from someone signed in, or from an app acting for them. */
export async function mayRead(request: Request, context: Context) {
  if (bearer(request)) return (await openConnections(context).find(request)) !== null;
  return (await whoIs(request, context)) !== null;
}
