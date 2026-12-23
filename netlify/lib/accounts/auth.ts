/**
 * Who's asking. People sign in with a passkey (passkeys.ts) and get a session, which is a
 * random secret in a cookie. Only its hash is stored, so a copy of the store can't sign anyone in.
 *
 * GUESTBOOK_KEY, named for the guestbook because that came first, does two things. It's my password,
 * until I turn that off, and it's half of what signs tokens. Changing it lets me back in if I lose
 * every passkey, signs everyone out and disconnects every app. The other half is random and kept in
 * the store, so knowing my password isn't enough to make a token, and a token can't be used to guess
 * my password.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "@netlify/functions";
import { openAccounts, type Person, type Way } from "./accounts.ts";

const MIN_KEY_LENGTH = 12;
const COOKIE = "__Host-studio";
const SESSION_DAYS = 14;
/** How long after signing in someone can change who or what gets in. */
const FRESH_MINUTES = 10;

/** What a token is for. A token of one kind is never accepted as another. */
type Kind =
  | "session"
  | "ceremony"
  | "code"
  | "access"
  | "refresh"
  | "token"
  | "preview"
  | "upload"
  | "google"
  | "visitor"
  | "search"
  | "search-key";
export type Site = Pick<Context, "deploy">;

/** Someone who's signed in. */
export interface Me {
  person: Person;
  /** Whether they signed in, or confirmed it was them, in the last few minutes. */
  isFresh: boolean;
  /** When this was asked, from before their account was read. */
  askedAt: number;
  by: Way;
  /** The id of the passkey they used. Sessions from before this was kept don't have it. */
  passkey?: string;
}

export const isLive = (site: Site) => site.deploy?.context === "production";
export const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");
export const newSecret = () => randomBytes(32).toString("base64url");

/** The key, or null if it's missing or too weak. */
export function ownerKey() {
  const key = process.env.GUESTBOOK_KEY ?? "";
  return key.length >= MIN_KEY_LENGTH ? key : null;
}

export function isPassword(given: unknown) {
  const key = ownerKey();
  return key !== null && typeof given === "string" && sameText(key, given);
}

/** Makes a signed, expiring token that holds some data. */
export async function seal(kind: Kind, data: object, seconds: number, site: Site) {
  const expires = Date.now() + seconds * 1000;
  const body = Buffer.from(JSON.stringify({ data, expires })).toString("base64url");
  return `${body}.${await sign(kind, body, site)}`;
}

/** Returns what's in a token, or null unless it's genuine, current and of this kind. */
export async function unseal<T>(kind: Kind, token: unknown, site: Site): Promise<T | null> {
  if (typeof token !== "string") return null;
  const [body, signature, ...rest] = token.split(".");
  if (!ownerKey() || !body || !signature || rest.length) return null;
  if (!sameText(await sign(kind, body, site), signature)) return null;

  const { data, expires } = JSON.parse(Buffer.from(body, "base64url").toString());
  return expires > Date.now() ? data : null;
}

/** Starts a session, and returns the cookie for it. */
export async function startSession(
  person: Person,
  site: Site,
  by: Way = "passkey",
  passkey?: string,
) {
  const seconds = SESSION_DAYS * 24 * 60 * 60;
  const expires = Date.now() + seconds * 1000;
  const secret = newSecret();
  const hash = await sign("session", secret, site);
  await openAccounts(site).addSession(person.id, expires, hash, { by, passkey });
  return cookie(COOKIE, `${person.id}.${expires}.${secret}`, seconds);
}

/** Ends the session a request came with, on the server too, and returns a cookie that clears it. */
export async function endSession(request: Request, site: Site) {
  const session = await readSession(request, site);
  if (session) await openAccounts(site).endSession(session.id, session.expires, session.hash);
  return cookie(COOKIE, "", 0);
}

/** Ends all of someone's sessions but the one this request came with. */
export async function endOtherSessions(request: Request, site: Site) {
  const session = await readSession(request, site);
  if (session) await openAccounts(site).endSessions(session.id, session.hash);
}

/** Who sent a request, or null if they aren't signed in. Their role is read fresh each time. */
export async function whoIs(request: Request, site: Site): Promise<Me | null> {
  const askedAt = Date.now();
  const session = await readSession(request, site);
  if (!session || session.expires < Date.now()) return null;
  const accounts = openAccounts(site);
  const [found, person] = await Promise.all([
    accounts.findSession(session.id, session.expires, session.hash),
    accounts.get(session.id),
  ]);
  if (!found || !person) return null;
  const isFresh = Date.now() - Date.parse(found.createdAt) < FRESH_MINUTES * 60_000;
  return { person, isFresh, askedAt, by: found.by, passkey: found.passkey };
}

/** Its hash is signed too, so that a new GUESTBOOK_KEY ends every session. */
async function readSession(request: Request, site: Site) {
  const parts = readCookie(request, COOKIE)?.match(/^([\w-]{1,36})\.(\d{13})\.([\w-]{43})$/);
  if (!parts || !ownerKey()) return null;
  const [, id, expires, secret] = parts;
  return { id, expires: Number(expires), hash: await sign("session", secret, site) };
}

export function readCookie(request: Request, name: string) {
  const cookies = request.headers.get("cookie")?.split(/;\s*/) ?? [];
  return cookies.find((pair) => pair.startsWith(`${name}=`))?.slice(name.length + 1);
}

/** Lax, because with Strict a preview link opened from Claude would ask for another sign-in. */
export function cookie(name: string, value: string, seconds: number, { forScripts = false } = {}) {
  const hidden = forScripts ? "" : " HttpOnly;";
  return `${name}=${value}; Path=/; Max-Age=${seconds};${hidden} Secure; SameSite=Lax`;
}

/** The token sent with a request, if there is one. */
export const bearer = (request: Request) =>
  request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];

/**
 * Whether a request came from this site's own pages. Browsers always send Origin
 * with a write, so this stops another site from using someone's cookie.
 */
export function isSameOrigin(request: Request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

/** Previews sign differently, so a token from one never works on the live site. */
export async function sign(kind: Kind, body: string, site: Site) {
  const secret = await openAccounts(site).signingSecret();
  const key = createHmac("sha256", secret).update(ownerKey()!).digest();
  const purpose = `${isLive(site) ? "live" : "preview"}:${kind}`;
  return createHmac("sha256", key).update(`${purpose}:${body}`).digest("base64url");
}

/** Hashing first gives timingSafeEqual the equal lengths it needs. */
export function sameText(a: string, b: string) {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}
