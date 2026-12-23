/**
 * Lets an app act for someone who can sign in. There are two ways.
 *
 * An app that supports it, like Claude, sends them here to say yes, using OAuth:
 *   1. The app sends them to /studio/connect/, where they sign in and allow it.
 *   2. They're sent back to the app with a one-minute code.
 *   3. The app trades the code for tokens. The code only works for whoever started step 1.
 *
 * For anything else, like a script, they make an access token at /studio/account/ and paste it in.
 * It has a name, an end date and its own limit on what it can do. Only a signed hash of it is kept,
 * so it's shown once, and a new GUESTBOOK_KEY ends it like everything else.
 *
 * Each connection is one entry in Netlify Blobs. Deleting it cuts the app off right away. An app
 * can never do more than its person can, even if their role changes later.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { DAY } from "../days.ts";
import { openBlobs } from "../posts/posts.ts";
import { tidyLine } from "../visitors/moderation.ts";
import { openAccounts, type Person, type Right, RIGHTS, rightsOf } from "./accounts.ts";
import { type App, findApp } from "./apps.ts";
import {
  bearer,
  type Me,
  newSecret,
  ownerKey,
  sameText,
  seal,
  sign,
  unseal,
  whoIs,
} from "./auth.ts";
import { Refused } from "./studio.ts";

const CODE_SECONDS = 60;
const ACCESS_SECONDS = 60 * 60;
const REPEAT_SECONDS = 60;
const REFRESH_SECONDS = 90 * 24 * 60 * 60;
const PASS_SECONDS = 30 * 60;

/** What an app can be allowed to do, in OAuth's words. Reading, drafts included, always comes with it. */
export const SCOPES = ["read", ...RIGHTS];

export interface Connection {
  id: string;
  /** Whose it is, by id. */
  person: string;
  app: string;
  can: Right[];
  createdAt: string;
  /** For OAuth: the app's own id, if it has one. */
  client?: string | null;
  /** For OAuth: the latest refresh token, and the one before in case the app missed the reply. */
  refresh?: { now: string; before?: string; at: number };
  /** For an access token made by hand. */
  token?: { hash: string; expires: number };
}

/** An app that's asking for something, and who it's asking for. */
export interface Caller {
  /** The connection it came through. */
  id: string;
  person: Person;
  app: string;
  can: Right[];
}

const Can = z.array(z.enum(RIGHTS)).max(RIGHTS.length);

/** An app never gets more than its person has. */
const within = (can: Right[], person: Person) =>
  rightsOf(person).filter((right) => can.includes(right));

/**
 * What a link made for an app opens, for half an hour: one draft's preview, image uploads, or the
 * upload of one video, by the id it's given while it arrives. It's for the app's browser or shell,
 * which don't have its token.
 */
interface Pass {
  connection: string;
  post?: string;
  video?: string;
}
type PassKind = "preview" | "upload";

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

/** What someone fills in to make an access token. */
export const TokenRequest = z.object({
  name: z.string().transform(tidyLine).pipe(z.string().min(1, "Give it a name.").max(60)),
  can: Can,
  days: z.union([z.literal(30), z.literal(90), z.literal(365)]),
});
type TokenRequest = z.infer<typeof TokenRequest>;

interface Code {
  id: string;
  person: string;
  app: string;
  client: string | null;
  redirectUri: string;
  challenge: string;
  can: Right[];
  approvedAt: number;
}

/** A token is only for this site's MCP server, so an app that wants another gets nothing. */
const isForUs = (resource: string | null | undefined, origin: string) =>
  !resource || resource.replace(/\/$/, "") === `${origin}/mcp`;

/** Where to send someone once they've said yes, and which app they allowed. */
export async function approve(
  asked: ConnectRequest,
  { person, askedAt }: Me,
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
    approvedAt: askedAt,
  };
  const url = new URL(asked.redirect_uri);
  url.searchParams.set("code", await seal("code", code, CODE_SECONDS, context));
  if (asked.state) url.searchParams.set("state", asked.state);
  url.searchParams.set("iss", origin); // so an app can tell which site answered
  return { url: url.href, app: app.name, can: code.can };
}

export function openConnections(context: Context) {
  const blobs = openBlobs(context);
  const key = (id: string) => `connections/${id}`;
  const read = (id: string): Promise<Connection | null> => blobs.get(key(id), { type: "json" });

  async function tokens({ id, can }: Connection, refresh: string) {
    return {
      token_type: "Bearer",
      access_token: await seal("access", { id }, ACCESS_SECONDS, context),
      expires_in: ACCESS_SECONDS,
      refresh_token: await seal("refresh", { id, refresh }, REFRESH_SECONDS, context),
      scope: ["read", ...can].join(" "),
    };
  }

  /** Everything connected, or one person's. Newest first, and without anything secret. */
  async function list(person?: string) {
    const { blobs: entries } = await blobs.list({ prefix: "connections/" });
    const all = await Promise.all(
      entries.map(({ key }): Promise<Connection | null> => blobs.get(key, { type: "json" })),
    );
    return all
      .filter((connection) => connection !== null)
      .filter((connection) => connection.person) // made before people had accounts, so it's over
      .filter((connection) => !person || connection.person === person)
      .map(({ id, person, app, can, createdAt, token }) => {
        return { id, person, app, can, createdAt, expires: token?.expires };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Trades a refresh token for new tokens, or returns null if it's no longer valid. Each works
   * once, or for a minute more in case the app missed the reply. After that, two copies of it are
   * in use and one may be stolen, so the app is disconnected.
   */
  async function renew(form: URLSearchParams): Promise<Awaited<ReturnType<typeof tokens>> | null> {
    const given = await unseal<{ id: string; refresh: string }>(
      "refresh",
      form.get("refresh_token"),
      context,
    );
    if (!given) return null;
    const entry = await blobs.getWithMetadata(key(given.id), { type: "json" });
    const connection: Connection | undefined = entry?.data;
    if (!connection?.person || !connection.refresh) return null;
    if (connection.client && form.get("client_id") !== connection.client) return null;
    if (!(await openAccounts(context).get(connection.person))) return null;

    const { now, before, at } = connection.refresh;
    if (given.refresh !== now) {
      if (given.refresh === before && Date.now() - at < REPEAT_SECONDS * 1000) {
        return tokens(connection, now);
      }
      await blobs.delete(key(given.id));
      return null;
    }
    const refresh = randomUUID();
    const next = { ...connection, refresh: { now: refresh, before: now, at: Date.now() } };
    const { modified } = await blobs.setJSON(key(given.id), next, { onlyIfMatch: entry!.etag! });
    return modified ? tokens(next, refresh) : renew(form); // the app asked twice at once
  }

  /** The connection a request's token belongs to, whichever kind of token it is. */
  async function connectionFor(token: string | undefined) {
    const made = token?.match(/^crjs_([0-9a-f-]{36})_([\w-]{43})$/);
    if (!made) {
      const access = await unseal<{ id: string }>("access", token, context);
      return access && read(access.id);
    }
    if (!ownerKey()) return null;
    const [, id, secret] = made;
    const connection = await read(id);
    if (!connection?.token) return null;
    return sameText(connection.token.hash, await sign("token", secret, context))
      ? connection
      : null;
  }

  /** Who a connection acts for and what it may do now, or null if it has ended. */
  async function callerFor(connection: Connection | null): Promise<Caller | null> {
    if (!connection || (connection.token && connection.token.expires <= Date.now())) return null;
    const person = await openAccounts(context).get(connection.person);
    // Getting a new passkey link ends everything before it, even what was being made meanwhile.
    if (!person || Date.parse(connection.createdAt) <= (person.replacedAt ?? 0)) return null;
    const { id } = connection;
    // So that a token named "Claude" can't pass for the real one.
    const app = connection.token ? `${connection.app} (token)` : connection.app;
    return { id, person, app, can: within(connection.can, person) };
  }

  return {
    /** Trades a code for tokens, or returns null if anything about it is wrong. */
    async start(form: URLSearchParams, origin: string) {
      const code = await unseal<Code>("code", form.get("code"), context);
      const proof = createHash("sha256").update(form.get("code_verifier") ?? "");
      if (!code || form.get("redirect_uri") !== code.redirectUri) return null;
      if (code.client && form.get("client_id") !== code.client) return null;
      if (!isForUs(form.get("resource"), origin)) return null;
      if (proof.digest("base64url") !== code.challenge) return null;

      // Using a code twice fails here, even if it's been disconnected in between.
      const accounts = openAccounts(context);
      if (!(await accounts.useOnce(code.id, code.approvedAt + CODE_SECONDS * 1000))) return null;
      const person = await accounts.get(code.person);
      if (!person || code.approvedAt <= (person.replacedAt ?? 0)) return null;

      const refresh = randomUUID();
      const connection: Connection = {
        id: code.id,
        person: code.person,
        app: code.app,
        client: code.client,
        can: code.can,
        createdAt: new Date(code.approvedAt).toISOString(),
        refresh: { now: refresh, at: Date.now() },
      };
      await blobs.setJSON(key(code.id), connection);
      return tokens(connection, refresh);
    },

    renew,

    /** Makes an access token. This is the only time it can be read. */
    async makeToken({ name, can, days }: TokenRequest, { person, askedAt }: Me) {
      const [id, secret] = [randomUUID(), newSecret()];
      const connection: Connection = {
        id,
        person: person.id,
        app: name,
        can: within(can, person),
        createdAt: new Date(askedAt).toISOString(),
        token: { hash: await sign("token", secret, context), expires: Date.now() + days * DAY },
      };
      await blobs.setJSON(key(id), connection);
      return { token: `crjs_${id}_${secret}`, can: connection.can };
    },

    /** Who a request is acting for, or null if it isn't allowed in. */
    find: async (request: Request) => callerFor(await connectionFor(bearer(request))),

    makePass: (kind: PassKind, pass: Pass) => seal(kind, pass, PASS_SECONDS, context),

    /** What a pass opens, or null if it's old, made up, or its app has lost the right to it. */
    async checkPass(kind: PassKind, given: string | null) {
      const pass = await unseal<Pass>(kind, given, context);
      const caller = pass && (await callerFor(await read(pass.connection)));
      if (!caller || (kind === "upload" && !caller.can.includes("draft"))) return null;
      return pass;
    },

    list,
    get: read,

    async remove(id: string) {
      await blobs.delete(key(id));
    },
    async removeAllFor(person: string) {
      await Promise.all((await list(person)).map(({ id }) => blobs.delete(key(id))));
    },
  };
}

/** Whether a request may see drafts: from someone signed in, or from an app acting for them. */
export async function mayRead(request: Request, context: Context) {
  if (bearer(request)) return (await openConnections(context).find(request)) !== null;
  return (await whoIs(request, context)) !== null;
}
