/**
 * Lets Claude act for me, using the OAuth steps that Claude's connectors expect:
 *
 *   1. Claude sends me to /studio/connect/, where I sign in and allow it.
 *   2. I'm sent back to Claude with a one-minute code.
 *   3. Claude trades the code for tokens. The code only works for whoever started step 1.
 *
 * Each connection is one entry in Netlify Blobs. Deleting it cuts Claude off right away.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { bearer, seal, unseal } from "./auth.ts";
import { openBlobs } from "./posts.ts";

const CODE_SECONDS = 60;
const ACCESS_SECONDS = 60 * 60;
const REFRESH_SECONDS = 90 * 24 * 60 * 60;
const PASS_SECONDS = 30 * 60;

export interface Connection {
  id: string;
  app: string;
  canPublish: boolean;
  createdAt: string;
  /** The latest refresh token, and the one before it in case Claude missed the reply. */
  refresh: string[];
}

/**
 * What a link made for Claude opens, for half an hour: one draft's preview, or image uploads. It's
 * for a browser or a shell, which don't have Claude's own token.
 */
interface Pass {
  connection: string;
  post?: string;
}
type PassKind = "preview" | "upload";

/** What Claude asks for when it sends me to the connect page. */
export const ConnectRequest = z.object({
  response_type: z.literal("code"),
  redirect_uri: z.string().refine(isClaude, "Only Claude can connect here."),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().optional(),
  canPublish: z.boolean(),
});
type ConnectRequest = z.infer<typeof ConnectRequest>;

interface Code {
  id: string;
  redirectUri: string;
  challenge: string;
  canPublish: boolean;
}

/** The Claude apps have one address. Claude Code listens on this computer, on any port. */
export function isClaude(address: string) {
  if (address === "https://claude.ai/api/mcp/auth_callback") return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/callback$/.test(address);
}

/** Where to send me once I've said yes. */
export function approve(asked: ConnectRequest, context: Context) {
  const code: Code = {
    id: randomUUID(),
    redirectUri: asked.redirect_uri,
    challenge: asked.code_challenge,
    canPublish: asked.canPublish,
  };
  const url = new URL(asked.redirect_uri);
  url.searchParams.set("code", seal("code", code, CODE_SECONDS, context));
  if (asked.state) url.searchParams.set("state", asked.state);
  return url.href;
}

export function openConnections(context: Context) {
  const blobs = openBlobs(context);
  const key = (id: string) => `connections/${id}`;

  function tokens(id: string, refresh: string) {
    return {
      token_type: "Bearer",
      access_token: seal("access", { id }, ACCESS_SECONDS, context),
      expires_in: ACCESS_SECONDS,
      refresh_token: seal("refresh", { id, refresh }, REFRESH_SECONDS, context),
    };
  }

  return {
    /** Trades a code for tokens, or returns null if anything about it is wrong. */
    async start(form: URLSearchParams) {
      const code = unseal<Code>("code", form.get("code"), context);
      const proof = createHash("sha256").update(form.get("code_verifier") ?? "");
      if (!code || form.get("redirect_uri") !== code.redirectUri) return null;
      if (proof.digest("base64url") !== code.challenge) return null;

      const refresh = randomUUID();
      const connection: Connection = {
        id: code.id,
        app: code.redirectUri.startsWith("https://claude.ai/") ? "Claude" : "Claude Code",
        canPublish: code.canPublish,
        createdAt: new Date().toISOString(),
        refresh: [refresh],
      };
      // The connection takes the code's id, so using a code twice fails here.
      const { modified } = await blobs.setJSON(key(code.id), connection, { onlyIfNew: true });
      return modified ? tokens(code.id, refresh) : null;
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

      const refresh = randomUUID();
      const next = { ...connection, refresh: [refresh, given.refresh] };
      const { modified } = await blobs.setJSON(key(given.id), next, { onlyIfMatch: entry!.etag! });
      return modified ? tokens(given.id, refresh) : null;
    },

    /** The connection a request belongs to, or null if it isn't allowed in. */
    async find(request: Request): Promise<Connection | null> {
      const access = unseal<{ id: string }>("access", bearer(request), context);
      return access && blobs.get(key(access.id), { type: "json" });
    },

    makePass: (kind: PassKind, pass: Pass) => seal(kind, pass, PASS_SECONDS, context),

    /** What a pass opens, or null if it's old, made up, or from a connection I've removed. */
    async checkPass(kind: PassKind, given: string | null) {
      const pass = unseal<Pass>(kind, given, context);
      return pass && (await blobs.getMetadata(key(pass.connection))) ? pass : null;
    },

    async list() {
      const { blobs: entries } = await blobs.list({ prefix: "connections/" });
      const all = await Promise.all(
        entries.map(({ key }): Promise<Connection | null> => blobs.get(key, { type: "json" })),
      );
      return all
        .filter((connection) => connection !== null)
        .map(({ refresh, ...shown }) => shown)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async remove(id: string) {
      await blobs.delete(key(id));
    },
  };
}
