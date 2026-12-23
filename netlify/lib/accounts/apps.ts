/**
 * Works out which app is asking to connect.
 *
 * An app says who it is with the address of a small file on its own site, a Client ID Metadata
 * Document, which lists where people may be sent back to. That's what the MCP specification asks
 * for now, and it needs nothing stored here. Claude can also use the older way, registering first.
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration
 */
import { z } from "zod";
import { Refused } from "./studio.ts";

const MAX_BYTES = 20_000;
const CLAUDE = ["https://claude.ai/api/mcp/auth_callback"];

export interface App {
  /** What to call it. Ends with the site that vouches for it, unless it's Claude. */
  name: string;
  /** Its file's address, or null for Claude when it registered first. */
  id: string | null;
  isClaude: boolean;
}

const Metadata = z.object({
  client_id: z.string(),
  // Nothing invisible, which could scramble the site's name that's shown after it.
  client_name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^\P{C}+$/u),
  redirect_uris: z.array(z.string()).min(1).max(20),
});

/** The Claude apps have one address. Claude Code listens on this computer, on any port. */
export const isClaude = (address: string) =>
  CLAUDE.includes(address) ||
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/callback$/.test(address);

/** Finds the app, and makes sure it's allowed to send people to this address. */
export async function findApp(id: string | undefined, redirect: string): Promise<App> {
  if (!id?.startsWith("https://")) {
    if (!isClaude(redirect)) throw new Refused(400, "That app didn't say who it is.");
    const name = CLAUDE.includes(redirect) ? "Claude" : "Claude Code";
    return { name, id: null, isClaude: true };
  }

  const { client_name, redirect_uris } = await readMetadata(id);
  if (!isSafe(redirect) || !redirect_uris.some((allowed) => isSameAddress(allowed, redirect))) {
    throw new Refused(400, "That app asked to send you somewhere it isn't allowed to.");
  }
  const { hostname } = new URL(id);
  const isAnthropic = hostname === "claude.ai";
  // The name is only a claim, and the site is where it came from.
  const name = isAnthropic ? client_name : `${client_name} (${hostname})`;
  return { name, id, isClaude: isAnthropic };
}

/**
 * Reads an app's file. The address comes from a stranger, so this only visits ordinary public
 * sites, never follows a redirect, and gives up early. Only someone signed in can cause it.
 */
async function readMetadata(id: string) {
  const unreadable = new Refused(400, "That app's details couldn't be read.");
  const url = URL.parse(id);
  const isPublic =
    url &&
    url.href === id &&
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    !url.hash &&
    url.pathname !== "/" &&
    /\.[a-z][a-z0-9-]*$/.test(url.hostname) && // not a bare name or an IP address
    !/\.(local|localhost|internal|lan|home|arpa)$/.test(url.hostname);
  if (!isPublic) throw unreadable;

  const text = await fetch(url, {
    redirect: "error",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  })
    .then((response) => (response.ok ? readUpTo(response, MAX_BYTES) : null))
    .catch(() => null);
  if (text === null) throw unreadable;

  try {
    const metadata = Metadata.parse(JSON.parse(text));
    if (metadata.client_id === id) return metadata;
  } catch {
    // Not JSON, or something is missing.
  }
  throw unreadable;
}

async function readUpTo(response: Response, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

const isLoopback = ({ protocol, hostname }: URL) =>
  protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);

/** An ordinary secure page, or a program on this computer. */
function isSafe(address: string) {
  const url = URL.parse(address);
  return url !== null && !url.hash && (url.protocol === "https:" || isLoopback(url));
}

/** Exactly the same, except that a program on this computer can listen on any port. */
function isSameAddress(allowed: string, asked: string) {
  if (allowed === asked) return true;
  const [a, b] = [URL.parse(allowed), URL.parse(asked)];
  if (!a || !b || !isLoopback(a) || !isLoopback(b)) return false;
  a.port = b.port = "";
  return a.href === b.href;
}
