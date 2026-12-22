/**
 * Finds out which company's AI agent sent a request, when that can be proved.
 *
 * Some agents sign their requests, and their company publishes the keys to check them with. This is
 * Web Bot Auth: https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/
 *
 * It proves whose software sent the request. It doesn't prove who was using it, and a request with
 * no signature proves nothing at all: it could be from a person or from any other agent.
 */
import { HTTP_MESSAGE_SIGNATURES_DIRECTORY, verify, type WebBotVerifier } from "web-bot-auth";
import { verifierFromJWK } from "web-bot-auth/crypto";

/**
 * Who can be verified. It's a fixed list, because otherwise anyone could sign as a site they made
 * up, and could make this one fetch any address they liked.
 */
const SIGNERS = new Map([
  ["https://chatgpt.com", "ChatGPT"],
  ["https://agent.bot.goog", "Google"],
]);

const HOUR = 60 * 60 * 1000;
const RETRY_AFTER = 60 * 1000;
const MAX_LENGTH = 100_000;

type Keys = Map<string, WebBotVerifier>;
const saved = new Map<string, { keys: Keys; until: number }>();

/** The company whose agent signed this request, or undefined if that can't be proved. */
export async function findSigner(request: Request): Promise<string | undefined> {
  if (!request.headers.has("signature-input")) return;
  let signer: string | undefined;
  try {
    await verify(request, {
      clockSkew: 30,
      async resolver({ keyid, signatureAgent }) {
        const site = signatureAgent?.uri.replace(/\/$/, "") ?? "";
        signer = SIGNERS.get(site);
        const key = signer && (await readKeys(site)).get(keyid);
        return key ? { ...key, keyid } : undefined;
      },
    });
    return signer;
  } catch (error) {
    console.warn("Couldn't verify a signature:", (error as Error).message);
  }
}

/** A company's current keys. If they can't be fetched, the last ones are used. */
async function readKeys(site: string): Promise<Keys> {
  const known = saved.get(site);
  if (known && known.until > Date.now()) return known.keys;
  try {
    const keys = await fetchKeys(site);
    saved.set(site, { keys, until: Date.now() + HOUR });
    return keys;
  } catch (error) {
    console.warn(`Couldn't get the keys from ${site}:`, (error as Error).message);
    const keys: Keys = known?.keys ?? new Map();
    saved.set(site, { keys, until: Date.now() + RETRY_AFTER });
    return keys;
  }
}

async function fetchKeys(site: string) {
  const response = await fetch(site + HTTP_MESSAGE_SIGNATURES_DIRECTORY, {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`It answered ${response.status}.`);
  const text = await response.text();
  if (text.length > MAX_LENGTH) throw new Error("It's too long.");

  const keys: Keys = new Map();
  for (const jwk of JSON.parse(text).keys) {
    // A kind of key that isn't supported here shouldn't stop the others from working.
    const key = await verifierFromJWK(jwk).catch(() => null);
    if (!key) continue;
    keys.set(key.keyid, key);
    // The draft names a key by its fingerprint, but Google's list has names of its own.
    if (jwk.kid) keys.set(jwk.kid, key);
  }
  return keys;
}

/** Forgets the keys, so that each test starts fresh. */
export const forgetKeys = () => saved.clear();
