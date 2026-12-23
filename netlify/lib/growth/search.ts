/**
 * Reads how often Google Search shows and brings people to each page, from my Search Console, and sends
 * it the posts' sitemap again when I publish.
 *
 * I connect it with a button on the growth page: I sign in to Google and let this site use Search
 * Console. Google has no narrower permission for sending a sitemap than one to manage Search Console, so
 * resubmitSitemap() is the only thing here that may change anything. It's the same Google client that
 * visitors sign in with, but only this asks for that, so they're never asked for more than their name and
 * email. What Google gives me for it is kept locked (lock, below), so a copy of the store can't use it.
 *
 * A connection from before that, or a service account's key in GOOGLE_SEARCH_KEY, can only read.
 */
import { createHash } from "node:crypto";
import { CompactEncrypt, compactDecrypt, importPKCS8, SignJWT } from "jose";
import { SITE } from "../../../src/config.ts";
import {
  cookie,
  newSecret,
  readCookie,
  sameText,
  seal,
  sign,
  type Site,
  unseal,
} from "../accounts/auth.ts";
import { settings } from "../visitors/google.ts";
import { type Found, openGrowth, Problem, type Source } from "./growth.ts";

const READ_ONLY = "https://www.googleapis.com/auth/webmasters.readonly";
const READ_AND_SEND = "https://www.googleapis.com/auth/webmasters";
const TOKENS = "https://oauth2.googleapis.com/token";
const TRIP = "__Host-search";
const TRIP_SECONDS = 10 * 60;
const TIMEOUT = 10_000;
const DAY = 86_400_000;
/** Google fills in the last few days late, so they're asked for again each time. */
const LATE_DAYS = 10;
/** The first check goes back as far as Google keeps. */
const FIRST_DAYS = 480;

/** What has to be the same when I come back from Google. */
interface Trip {
  state: string;
  verifier: string;
}

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const daysAgo = (days: number) => dayOf(Date.now() - days * DAY);

export const canConnectSearch = () => settings() !== null;

/** Whether there's anything to read it with. */
export const isSearchOn = async (site: Site) =>
  Boolean(process.env.GOOGLE_SEARCH_KEY || (await openGrowth(site).readSearchLock()));

function client() {
  const google = settings();
  if (!google) throw new Problem("Set up signing in with Google first.");
  return google;
}

/** Must match an address listed for the client in Google's console exactly. */
const returnAddress = (request: Request) => new URL("/studio/growth/", request.url).href;

/** Where I allow it, and the cookie that says it was this browser that asked. */
export async function leaveForSearch(request: Request, site: Site) {
  const trip: Trip = { state: newSecret(), verifier: newSecret() };
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: client().id,
    redirect_uri: returnAddress(request),
    response_type: "code",
    scope: READ_AND_SEND,
    state: trip.state,
    code_challenge: createHash("sha256").update(trip.verifier).digest("base64url"),
    code_challenge_method: "S256",
    access_type: "offline", // so that it keeps working while I'm away
    prompt: "consent select_account", // without "consent", Google only allows that the first time
  }).toString();
  return {
    url: url.href,
    cookie: cookie(TRIP, await seal("search", trip, TRIP_SECONDS, site), TRIP_SECONDS),
  };
}

/** Finishes connecting, if that account can see this site. Returns a cookie that clears the trip's. */
export async function finishSearch(
  request: Request,
  site: Site,
  { code, state }: { code: string; state: string },
) {
  const trip = await unseal<Trip>("search", readCookie(request, TRIP), site);
  if (!trip || !sameText(state, trip.state)) {
    throw new Problem("That took too long, or started somewhere else. Please connect it again.");
  }
  const { id, secret } = client();
  const { access_token, refresh_token, scope } = await askForToken(
    {
      grant_type: "authorization_code",
      code,
      client_id: id,
      client_secret: secret,
      redirect_uri: returnAddress(request),
      code_verifier: trip.verifier,
    },
    "Google didn’t accept that. Please connect it again.",
  );
  if (!refresh_token || !scope?.split(" ").includes(READ_AND_SEND)) {
    throw new Problem("Google didn’t let the site use Search Console. Please connect it again.");
  }
  const property = await findProperty(access_token);
  if (!property) {
    throw new Problem(
      "That Google account can’t see this site in Search Console. Connect it again with the one that can.",
    );
  }
  await openGrowth(site).saveSearchLock(await lock(refresh_token, site), { canSubmit: true });
  return cookie(TRIP, "", 0);
}

/** Null when it isn't set up. */
export async function readSearch(site: Site, { numbers: known }: Source): Promise<Found | null> {
  const token = await getToken(site);
  if (!token) return null;
  const property = await findProperty(token);
  if (!property) {
    throw new Problem("Google answered, but Search Console hasn’t given it access to this site.");
  }

  // Starts before the last saved day, however long ago that was, so that no day goes unasked. A day
  // that Google leaves out of its answer really is zero.
  const last = Object.keys(known.impressions ?? {})
    .sort()
    .at(-1);
  const first = daysAgo(FIRST_DAYS);
  const again = last ? dayOf(Date.parse(last) - LATE_DAYS * DAY) : first;
  const startDate = again > first ? again : first;
  const query = (dimensions: string[]) =>
    ask<{ rows?: { keys: string[]; clicks: number; impressions: number }[] }>(
      token,
      `/${encodeURIComponent(property)}/searchAnalytics/query`,
      { startDate, endDate: daysAgo(0), dimensions, rowLimit: 25_000 },
    );
  // Asked twice, because a search that shows two of my pages counts once for the site.
  const [whole, pages] = await Promise.all([query(["date"]), query(["date", "page"])]);

  const numbers: Source["numbers"] = { impressions: {}, clicks: {} };
  const add = (what: string, day: string, count: number) => {
    const days = (numbers[what] ??= {});
    days[day] = (days[day] ?? 0) + count;
  };
  for (const { keys, clicks, impressions } of whole.rows ?? []) {
    add("impressions", keys[0], impressions);
    add("clicks", keys[0], clicks);
  }
  for (const { keys, clicks, impressions } of pages.rows ?? []) {
    const { pathname } = new URL(keys[1]);
    add(`${pathname} impressions`, keys[0], impressions);
    add(`${pathname} clicks`, keys[0], clicks);
  }
  return { numbers };
}

/**
 * Asks Google to read the posts' sitemap again. Returns false when it isn't connected in a way that
 * allows that. Then Google still finds new posts, only later, because robots.txt lists the sitemap.
 */
export async function resubmitSitemap(site: Site) {
  if (!(await openGrowth(site).canSubmitSitemap())) return false;
  const token = await getToken(site);
  const property = token && (await findProperty(token));
  if (!property) throw new Error("this site isn't in that Search Console");
  const sitemap = encodeURIComponent(`${SITE}/blog/sitemap.xml`);
  await send(token, `/${encodeURIComponent(property)}/sitemaps/${sitemap}`, "PUT");
  return true;
}

async function ask<T>(token: string, path: string, body?: object): Promise<T> {
  return (await send(token, path, body ? "POST" : "GET", body)).json();
}

async function send(token: string, path: string, method: string, body?: object) {
  const response = await fetch(`https://www.googleapis.com/webmasters/v3/sites${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (response.status === 403) {
    throw new Problem("Google said no. Check that the Search Console API is on in Google Cloud.");
  }
  if (!response.ok) throw new Error(`Google Search answered ${response.status}`);
  return response;
}

/** This site's name in Search Console, if whoever the token is for can see its numbers. */
async function findProperty(token: string) {
  const { siteEntry = [] } = await ask<{
    siteEntry?: { siteUrl: string; permissionLevel?: string }[];
  }>(token, "");
  const host = new URL(process.env.URL ?? "http://localhost").hostname;
  return siteEntry
    .filter(({ permissionLevel }) => permissionLevel !== "siteUnverifiedUser")
    .map(({ siteUrl }) => siteUrl)
    .find((url) =>
      url.startsWith("sc-domain:")
        ? `.${host}`.endsWith(`.${url.slice("sc-domain:".length)}`)
        : new URL(url).hostname === host,
    );
}

/** A token for Search Console, for an hour. Null when nothing is set up. */
async function getToken(site: Site) {
  const locked = await openGrowth(site).readSearchLock();
  if (locked) {
    const again = "Google stopped letting the site read Search Console. Please connect it again.";
    const refresh_token = await unlock(locked, site);
    if (!refresh_token) throw new Problem(again);
    const { id, secret } = client();
    const { access_token } = await askForToken(
      { grant_type: "refresh_token", refresh_token, client_id: id, client_secret: secret },
      again,
    );
    return access_token;
  }

  const key = process.env.GOOGLE_SEARCH_KEY;
  if (!key) return null;
  let assertion: string;
  try {
    const { client_email, private_key } = JSON.parse(key);
    assertion = await new SignJWT({ scope: READ_ONLY })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(client_email)
      .setAudience(TOKENS)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(await importPKCS8(private_key, "RS256"));
  } catch {
    throw new Problem("GOOGLE_SEARCH_KEY should be the whole JSON file that Google gave you.");
  }
  const { access_token } = await askForToken(
    { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion },
    "Google didn’t accept GOOGLE_SEARCH_KEY.",
  );
  return access_token;
}

/** `refused` is what to tell me when Google says no, rather than that it's having trouble. */
async function askForToken(body: Record<string, string>, refused: string) {
  const response = await fetch(TOKENS, {
    method: "POST",
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (response.status >= 500 || response.status === 429) {
    throw new Error(`Google answered ${response.status} for a token`);
  }
  if (!response.ok) throw new Problem(refused);
  return response.json() as Promise<{
    access_token: string;
    refresh_token?: string;
    scope?: string;
  }>;
}

/** The key for the lock comes from GUESTBOOK_KEY, so changing that disconnects this too. */
const lockKey = async (site: Site) => Buffer.from(await sign("search-key", "", site), "base64url");

const lock = async (secret: string, site: Site) =>
  new CompactEncrypt(new TextEncoder().encode(secret))
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .encrypt(await lockKey(site));

async function unlock(locked: string, site: Site) {
  const key = await lockKey(site);
  const opened = await compactDecrypt(locked, key).catch(() => null);
  return opened && new TextDecoder().decode(opened.plaintext);
}
