/**
 * Who may write on the site: me, and any copy of Claude I've connected.
 *
 * GUESTBOOK_KEY, named for the guestbook because that came first, is both my password
 * and the secret that signs every token. So nothing here needs a user table, and
 * changing it signs everyone out at once. A key short enough to guess is refused, and
 * sign-in limits how often anyone can try.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "@netlify/functions";

const MIN_KEY_LENGTH = 12;
const COOKIE = "__Host-studio";
const SESSION_DAYS = 14;

/** What a token is for. A token of one kind is never accepted as another. */
type Kind = "session" | "code" | "access" | "refresh" | "preview" | "upload";
type Site = Pick<Context, "deploy">;

export const isLive = (site: Site) => site.deploy?.context === "production";

/** The key, or null if it's missing or too weak. With no key, nobody can sign in. */
export function ownerKey() {
  const key = process.env.GUESTBOOK_KEY ?? "";
  return key.length >= MIN_KEY_LENGTH ? key : null;
}

export function isPassword(given: unknown) {
  const key = ownerKey();
  return key !== null && typeof given === "string" && sameText(key, given);
}

/** Makes a signed, expiring token that holds some data. */
export function seal(kind: Kind, data: object, seconds: number, site: Site) {
  const expires = Date.now() + seconds * 1000;
  const body = Buffer.from(JSON.stringify({ data, expires })).toString("base64url");
  return `${body}.${sign(kind, body, site)}`;
}

/** Returns what's in a token, or null unless it's genuine, current and of this kind. */
export function unseal<T>(kind: Kind, token: unknown, site: Site): T | null {
  if (typeof token !== "string") return null;
  const [body, signature, ...rest] = token.split(".");
  if (!ownerKey() || !body || !signature || rest.length) return null;
  if (!sameText(sign(kind, body, site), signature)) return null;

  const { data, expires } = JSON.parse(Buffer.from(body, "base64url").toString());
  return expires > Date.now() ? data : null;
}

export function sessionCookie(site: Site) {
  const seconds = SESSION_DAYS * 24 * 60 * 60;
  return cookie(seal("session", {}, seconds, site), seconds);
}

export const endedCookie = () => cookie("", 0);

export function isSignedIn(request: Request, site: Site) {
  const cookies = request.headers.get("cookie")?.split(/;\s*/) ?? [];
  const token = cookies.find((pair) => pair.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  return unseal("session", token, site) !== null;
}

/** The token sent with a request, if there is one. */
export const bearer = (request: Request) =>
  request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];

/**
 * Whether a request came from this site's own pages. Browsers always send Origin
 * with a write, so this stops another site from using my cookie.
 */
export function isSameOrigin(request: Request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

/** Lax, because with Strict a preview link opened from Claude would ask me to sign in again. */
function cookie(value: string, seconds: number) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
}

/** Previews sign differently, so a token from one never works on the live site. */
function sign(kind: Kind, body: string, site: Site) {
  const purpose = `${isLive(site) ? "live" : "preview"}:${kind}`;
  return createHmac("sha256", ownerKey()!).update(`${purpose}:${body}`).digest("base64url");
}

/** Hashing first gives timingSafeEqual the equal lengths it needs. */
function sameText(a: string, b: string) {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}
