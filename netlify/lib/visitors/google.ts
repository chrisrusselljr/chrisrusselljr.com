/**
 * Visitors who sign in with Google to sign the guestbook or reply. It's optional, and it's off
 * unless both of the settings below are there.
 *
 * It has nothing to do with the accounts in lib/accounts/. A visitor's cookie has its own name and its
 * own kind of token, so it can't open the studio, not even with my own email address.
 *
 * Nothing is stored here. Google gives a name and an email, and those stay in a signed cookie in
 * the visitor's browser until they sign out, or don't come back for a year. Signing in says nothing
 * about their visits: lib/stats/remembered.ts only adds the account to a history they said yes to.
 *
 * This is Google's server flow, so no page loads any script of theirs:
 * https://developers.google.com/identity/openid-connect/openid-connect
 */
import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { EMAIL, FIRST_NAMES, LAST_NAME } from "../../../src/config.ts";
import {
  cookie,
  isSameOrigin,
  newSecret,
  ownerKey,
  readCookie,
  sameText,
  seal,
  type Site,
  unseal,
} from "../accounts/auth.ts";
import { tidyLine } from "./moderation.ts";

export interface Visitor {
  /** Google's number for the account. It never changes. Only they can see it, in the copy
   * of what's kept about them. */
  account: string;
  name: string;
  /** Only ever shown to them and to me. Missing if Google hasn't checked that it's theirs. */
  email?: string;
  /** The address of their picture, on Google's server. */
  picture?: string;
  /** When their cookie was last made. Sign-ins from before people stayed signed in don't have it. */
  renewedAt?: number;
}

/** What has to be the same when someone comes back from Google. */
interface Trip {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
}

const VISITOR = "__Host-visitor";
/** Tells the page's scripts that there's a sign-in to ask about. Must match src/lib/visitor.ts. */
const SIGNED_IN = "__Host-signed-in";
const TRIP = "__Host-google";
/** Counted from their last visit, give or take a week. Browsers don't keep a cookie much longer. */
const VISITOR_SECONDS = 365 * 24 * 60 * 60;
const RENEW_AFTER = 7 * 24 * 60 * 60 * 1000;
const TRIP_SECONDS = 10 * 60;
const MAX_NAME = 60;
const MAX_PICTURE_BYTES = 1_000_000;

const KEYS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

/** The settings, or null if signing in with Google is off. lib/growth/search.ts uses them too. */
export function settings() {
  const { GOOGLE_SIGN_IN_ID: id, GOOGLE_SIGN_IN_SECRET: secret } = process.env;
  return id && secret && ownerKey() ? { id, secret } : null;
}

export const isGoogleOn = () => settings() !== null;

/** Must match an address listed for the client in Google's console exactly. */
const returnAddress = (request: Request) => new URL("/api/visitor/google/done", request.url).href;

/** Only pages with a form, so that a link can't use this to send people anywhere else. */
const safeNext = (next: string | null) =>
  next && /^\/(guestbook|message|blog\/[a-z0-9-]{1,80})\/$/.test(next) ? next : "/guestbook/";

/** Where to send someone to sign in, and the cookie that says it was this browser that asked. */
export async function leaveForGoogle(request: Request, site: Site) {
  const google = settings();
  if (!google) return null;
  const trip: Trip = {
    state: newSecret(),
    nonce: newSecret(),
    verifier: newSecret(),
    next: safeNext(new URL(request.url).searchParams.get("next")),
  };
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: google.id,
    redirect_uri: returnAddress(request),
    response_type: "code",
    scope: "openid email profile",
    state: trip.state,
    nonce: trip.nonce,
    code_challenge: createHash("sha256").update(trip.verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return {
    to: url.href,
    cookie: cookie(TRIP, await seal("google", trip, TRIP_SECONDS, site), TRIP_SECONDS),
  };
}

/** Finishes signing in. Says where to go next, with the outcome after the "#" for the page to show. */
export async function returnFromGoogle(request: Request, site: Site) {
  const answer = new URL(request.url).searchParams;
  const trip = await unseal<Trip>("google", readCookie(request, TRIP), site);
  const cookies = [cookie(TRIP, "", 0)];
  if (!trip || !sameText(answer.get("state") ?? "", trip.state)) {
    return { to: `${safeNext(null)}#sign-in-failed`, cookies };
  }
  // Someone who pressed Cancel knows that they did.
  if (answer.get("error") === "access_denied") return { to: trip.next, cookies };

  try {
    const visitor = await askGoogle(answer.get("code"), trip, request);
    cookies.push(...(await keepSignedIn(visitor, site)));
    return { to: `${trip.next}#signed-in`, cookies, visitor };
  } catch (error) {
    console.error("Couldn't finish a Google sign-in:", (error as Error).message);
    return { to: `${trip.next}#sign-in-failed`, cookies };
  }
}

/** The cookies that keep someone signed in until they sign out. */
async function keepSignedIn(visitor: Visitor, site: Site) {
  const token = await seal("visitor", { ...visitor, renewedAt: Date.now() }, VISITOR_SECONDS, site);
  // In this order, because Netlify's local server only passes on the last one.
  return [
    cookie(SIGNED_IN, "1", VISITOR_SECONDS, { forScripts: true }),
    cookie(VISITOR, token, VISITOR_SECONDS),
  ];
}

/**
 * New cookies for someone who's still coming back, about once a week. Not on every page, or one still
 * loading could undo a sign-out. A sign-in from before this ends after 30 days, as people were told.
 */
export async function renew(visitor: Visitor, site: Site) {
  const isDue = visitor.renewedAt && Date.now() - visitor.renewedAt > RENEW_AFTER;
  return isDue ? keepSignedIn(visitor, site) : [];
}

/** Swaps the code Google sent for who it was, and checks that the answer is Google's and for us. */
async function askGoogle(code: string | null, trip: Trip, request: Request): Promise<Visitor> {
  const google = settings();
  if (!google || !code) throw new Error("There was no code, or it's turned off.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: google.id,
      client_secret: google.secret,
      redirect_uri: returnAddress(request),
      code_verifier: trip.verifier,
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Google answered ${response.status}.`);
  const { id_token } = await response.json();

  const { payload } = await jwtVerify(id_token, KEYS, {
    audience: google.id,
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    algorithms: ["RS256"],
    requiredClaims: ["exp", "sub"],
  });
  if (payload.nonce !== trip.nonce) throw new Error("That answer was for another sign-in.");

  const name = tidyLine(payload.name).slice(0, MAX_NAME).trim();
  if (!name) throw new Error("That account has no name.");
  const email = payload.email_verified === true ? tidyLine(payload.email) : "";
  const picture = checkPicture(payload.picture);
  return { account: payload.sub!, name, email: email || undefined, picture };
}

/** A picture's address, if it's on one of Google's servers for pictures. Others there can be rented. */
function checkPicture(value: unknown) {
  const url = typeof value === "string" && value.length <= 500 ? URL.parse(value) : null;
  const isGoogles = /^lh[3-6]\.googleusercontent\.com$/.test(url?.host ?? "");
  const isPlain = url?.protocol === "https:" && !url.username && !url.password;
  return url && isGoogles && isPlain ? url.href : undefined;
}

/** Who's signed in with Google, or null. Anything else in the browser's cookies is ignored. */
export async function whichVisitor(request: Request, site: Site): Promise<Visitor | null> {
  if (!isGoogleOn()) return null;
  const visitor = await unseal<Visitor>("visitor", readCookie(request, VISITOR), site);
  return visitor?.account ? visitor : null; // the first ones on the preview had none
}

/** Where their own page finds their picture. It changes with the picture, so browsers can keep it. */
export const pictureAddress = ({ picture }: Visitor) =>
  picture &&
  `/api/visitor/picture?v=${createHash("sha256").update(picture).digest("base64url").slice(0, 12)}`;

/** Their picture, passed on by this site so that Google isn't told which pages they open. */
export async function fetchPicture(visitor: Visitor | null) {
  const address = checkPicture(visitor?.picture);
  if (!address) return null;
  const signal = AbortSignal.timeout(5000);
  const picture = await fetch(address, { redirect: "error", signal }).catch(() => null);
  const type = picture?.headers.get("content-type") ?? "";
  if (!picture?.ok || !picture.body || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
  const bytes = await readUpTo(MAX_PICTURE_BYTES, picture.body).catch(() => null);
  if (!bytes) return null;
  return new Response(bytes, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Everything in `body`, or null as soon as there's more than `max` of it. */
async function readUpTo(max: number, body: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The same, for something they're posting. Another site's page can't post as them. */
export const whoIsPosting = async (request: Request, site: Site) =>
  isSameOrigin(request) ? whichVisitor(request, site) : null;

export const forgetVisitor = () => [
  cookie(SIGNED_IN, "", 0, { forScripts: true }),
  cookie(VISITOR, "", 0),
];

/** A Google account can have any name, so one with mine has to have my address too. */
export const isPosingAsMe = ({ name, email }: Pick<Visitor, "name" | "email">) =>
  looksLikeName(name, FIRST_NAMES, LAST_NAME) && email?.toLowerCase() !== EMAIL.toLowerCase();

/** Letters from other alphabets, and digits, that pass for plain ones. */
const LOOKALIKES: Record<string, string> = Object.fromEntries(
  [
    "aаα4",
    "cсϲ",
    "eеєε3",
    "hһнη",
    "iіιıl1|ӏ!",
    "kкκ",
    "mм",
    "oоοσ0",
    "pрρ",
    "rгʀ",
    "sѕꜱ5$",
    "tтτ",
    "uυս",
    "xхχ",
    "yуγ",
  ].flatMap(([letter, ...others]) => others.map((other) => [other, letter])),
);

/**
 * Text with only its letters, digits and spaces, all in one plain form. An "l" becomes an "i", because
 * a capital "I" looks the same. `gap` replaces invisible characters.
 */
const plain = (text: string, gap = "") =>
  [...text.normalize("NFKD").toLowerCase()]
    .map((letter) => LOOKALIKES[letter] ?? letter)
    .join("")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, gap)
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * Whether text could be read as someone's name, with accents, middle names and lookalike letters
 * ignored. `last` is empty for someone who goes by one name.
 */
export function looksLikeName(text: string, firsts: string[], last: string) {
  // One letter of a double at the end is easy to miss, as in Cottrel for Cottrell.
  const end = plain(last).replace(/(.)\1$/u, "$1$1?");
  // An invisible character can split a word, or stand in for the space between two.
  return ["", " "].some((gap) => {
    const words = plain(text, gap);
    return firsts
      .map((first) => plain(first))
      .some((start) => {
        if (!start) return false;
        const either = end ? `${start}( .+)? ${end}|${end}( .+)? ${start}` : start;
        if (new RegExp(`(?<![\\p{L}\\p{N}])(${either})(?![\\p{L}\\p{N}])`, "u").test(words))
          return true;
        // Run together, a short name can sit inside someone else's, like Ann Lee in Joann Leeds.
        const together = `${start}${plain(last)}`.replaceAll(" ", "");
        return together.length >= 10 && words.replaceAll(" ", "").includes(together);
      });
  });
}
