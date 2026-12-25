/**
 * Signing in with a passkey: Touch ID, Face ID, a phone, or a security key such as a YubiKey.
 * SimpleWebAuthn does the cryptography. This decides who may make one, and what it opens.
 *
 * Each step takes two requests. The first gets a challenge, which is also kept in a signed cookie
 * with what it's for. The second sends back what the device signed. A challenge works once, for
 * five minutes, and only for what it was made for.
 */
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Context } from "@netlify/functions";
import { DOMAIN, HOST, OWNER } from "../../../src/config.ts";
import { isLive } from "../storage/store.ts";
import { type Invite, openAccounts, OWNER_ID, type Passkey, type Person } from "./accounts.ts";
import { record, warnMe } from "./activity.ts";
import { cookie, hashOf, readCookie, seal, unseal } from "./auth.ts";
import { openConnections } from "./connections.ts";
import { Refused } from "./studio.ts";

/** Imported when someone signs in or adds a passkey, because it's hundreds of files. */
const webauthn = () => import("@simplewebauthn/server");

const COOKIE = "__Host-passkey";
const CHALLENGE_SECONDS = 5 * 60;
const MAX_PASSKEYS = 10;

/** What a challenge is for. */
type Purpose =
  { for: "sign-in" } | { for: "join"; invite: string } | { for: "add"; person: string };
type Ceremony = Purpose & { challenge: string; expires: number };

/** A device answers a challenge with one of these. SimpleWebAuthn checks everything inside. */
export type NewPasskey = RegistrationResponseJSON;
export type UsedPasskey = AuthenticationResponseJSON;

/**
 * The name passkeys belong to. The live site only takes its real name, because each deploy also
 * has a netlify.app address, where a password I've turned off would otherwise still work.
 * Previews and local copies use their own name, so their passkeys stay there.
 */
export function hostOf(request: Request, context: Context) {
  const { hostname } = new URL(request.url);
  if (!isLive(context)) return hostname;
  if (hostname === DOMAIN || hostname === `www.${DOMAIN}`) return DOMAIN;
  throw new Refused(403, `Please sign in at ${HOST}.`);
}

async function remember(purpose: Purpose, challenge: string, context: Context) {
  const expires = Date.now() + CHALLENGE_SECONDS * 1000;
  const ceremony = { ...purpose, challenge, expires };
  return cookie(
    COOKIE,
    await seal("ceremony", ceremony, CHALLENGE_SECONDS, context),
    CHALLENGE_SECONDS,
  );
}

async function recall<T extends Purpose["for"]>(
  request: Request,
  context: Context,
  ...allowed: T[]
) {
  const found = await unseal<Ceremony>("ceremony", readCookie(request, COOKIE), context);
  if (!found || !allowed.includes(found.for as T)) {
    throw new Refused(400, "That took too long. Please try again.");
  }
  return found as Extract<Ceremony, { for: T }>;
}

/** The first step of signing in. The device finds the right passkey, so nobody types a name. */
export async function askForPasskey(request: Request, context: Context) {
  const { generateAuthenticationOptions } = await webauthn();
  const options = await generateAuthenticationOptions({
    rpID: hostOf(request, context),
    userVerification: "required",
  });
  return { options, cookie: await remember({ for: "sign-in" }, options.challenge, context) };
}

/** The second step. Every mistake gets the same answer, so it can't be used to look for accounts. */
export async function usePasskey(request: Request, response: UsedPasskey, context: Context) {
  const { challenge, expires } = await recall(request, context, "sign-in");
  const host = hostOf(request, context);
  const accounts = openAccounts(context);
  const wrong = new Refused(401, "That passkey doesn't work here. It may have been removed.");

  const id = Buffer.from(String(response?.response?.userHandle ?? ""), "base64url").toString();
  const person = /^[\w-]{1,36}$/.test(id) ? await accounts.get(id) : null;
  const passkey = person?.passkeys.find((key) => key.id === response.id && key.host === host);
  if (!person || !passkey) throw wrong;

  const { verifyAuthenticationResponse } = await webauthn();

  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: new URL(request.url).origin,
    expectedRPID: host,
    requireUserVerification: true,
    credential: {
      id: passkey.id,
      publicKey: new Uint8Array(Buffer.from(passkey.publicKey, "base64url")),
      counter: passkey.counter,
    },
  }).catch(() => ({ verified: false, authenticationInfo: null }));
  if (!verified || !authenticationInfo) throw wrong;
  if (!(await accounts.useOnce(challenge, expires))) throw wrong;

  const used = { counter: authenticationInfo.newCounter, usedAt: new Date().toISOString() };
  const now = await accounts.change(person.id, (current) => ({
    ...current,
    passkeys: current.passkeys.map((key) => (key.id === passkey.id ? { ...key, ...used } : key)),
  }));
  // Removed while this was running, which counts.
  if (!now?.passkeys.some(({ id }) => id === passkey.id)) throw wrong;
  return now;
}

/** Asks a device to make a passkey for someone. */
async function askForNew(
  request: Request,
  context: Context,
  purpose: Purpose,
  person: Pick<Person, "id" | "name">,
  passkeys: Passkey[] = [],
) {
  const host = hostOf(request, context);
  const { generateRegistrationOptions } = await webauthn();
  const options = await generateRegistrationOptions({
    rpName: DOMAIN,
    rpID: host,
    userID: new TextEncoder().encode(person.id),
    userName: person.name,
    userDisplayName: person.name,
    // Stored on the device, so signing in needs no name, and always behind a fingerprint, face or PIN.
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials: passkeys
      .filter((key) => key.host === host)
      .map(({ id, transports }) => ({ id, transports })),
  });
  return { options, cookie: await remember(purpose, options.challenge, context) };
}

/** For someone with an invite link. */
export async function askToJoin(request: Request, secret: string, context: Context) {
  const hash = hashOf(secret);
  const invite = await openAccounts(context).findInvite(hash);
  if (!invite) throw noInvite();
  const person = { id: invite.person, name: invite.name };
  const asked = await askForNew(request, context, { for: "join", invite: hash }, person);
  return { ...asked, name: invite.name, role: invite.role };
}

const noInvite = () =>
  new Refused(410, `This link has expired or been used. Please ask ${OWNER} for a new one.`);

/** For someone who's signed in and wants another, such as a security key kept in a drawer. */
export function askToAdd(request: Request, person: Person, context: Context) {
  return askForNew(request, context, { for: "add", person: person.id }, person, person.passkeys);
}

/** Checks a new passkey and saves it. Returns whose it is. `signedIn` is needed to add another. */
export async function savePasskey(
  request: Request,
  response: NewPasskey,
  context: Context,
  signedIn?: Person,
) {
  const ceremony = signedIn
    ? await recall(request, context, "add")
    : await recall(request, context, "join");
  const host = hostOf(request, context);
  const accounts = openAccounts(context);

  const { verifyRegistrationResponse } = await webauthn();

  const { verified, registrationInfo } = await verifyRegistrationResponse({
    response,
    expectedChallenge: ceremony.challenge,
    expectedOrigin: new URL(request.url).origin,
    expectedRPID: host,
    requireUserVerification: true,
  }).catch(() => ({ verified: false, registrationInfo: undefined }));
  if (!verified || !registrationInfo) {
    throw new Refused(400, "That passkey couldn't be checked. Please try again.");
  }
  if (!(await accounts.useOnce(ceremony.challenge, ceremony.expires))) {
    throw new Refused(400, "That took too long. Please try again.");
  }

  const { credential, credentialDeviceType } = registrationInfo;
  const isPortable = credential.transports?.some((way) => way === "usb" || way === "nfc");
  const passkey: Passkey = {
    id: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    transports: credential.transports,
    host,
    label:
      isPortable && credentialDeviceType === "singleDevice"
        ? "Security key"
        : credentialDeviceType === "multiDevice"
          ? "Synced passkey"
          : "This device",
    createdAt: new Date().toISOString(),
  };

  switch (ceremony.for) {
    case "join":
      return join(passkey, ceremony.invite, context);
    case "add":
      if (ceremony.person !== signedIn?.id) throw new Refused(403, "Not allowed.");
      return add(passkey, signedIn, context);
  }
}

/** Names one of someone's own passkeys, so they can tell them apart. No name goes back to its kind. */
export async function namePasskey(
  { id: person }: Person,
  id: string,
  name: string,
  context: Context,
) {
  const now = await openAccounts(context).change(person, (current) => {
    if (!current.passkeys.some((key) => key.id === id)) {
      throw new Refused(404, "That passkey has been removed.");
    }
    return {
      ...current,
      passkeys: current.passkeys.map((key) =>
        key.id === id ? { ...key, name: name || undefined } : key,
      ),
    };
  });
  if (!now) throw new Refused(401, "Please sign in.");
  return now;
}

async function join(passkey: Passkey, hash: string, context: Context) {
  const accounts = openAccounts(context);
  const invite: Invite | null = await accounts.findInvite(hash);
  if (!invite || !(await accounts.useOnce(hash, invite.expires))) throw noInvite();
  await accounts.removeInvite(hash);

  const { person: id, name, role, isReset } = invite;
  if (isReset) {
    const person = await replacePasskeys(id, passkey, context);
    if (!person) throw noInvite(); // I removed them after sending it.
    // Whoever has the lost passkey may have connected something, or have an older link.
    await Promise.all([accounts.removeInvitesFor(id), openConnections(context).removeAllFor(id)]);
    await record(context, { who: name, did: "replaced their passkeys with a link" });
    await warnMe(`${name} used your link to replace their passkeys.`, context);
    return person;
  }
  const person: Person = { id, name, role, createdAt: passkey.createdAt, passkeys: [passkey] };
  await accounts.add(person);
  await record(context, {
    who: name,
    did: `joined as ${role === "admin" ? "an admin" : "a writer"}`,
  });
  await warnMe(`${name} used your invite and can now sign in.`, context);
  return person;
}

async function replacePasskeys(id: string, passkey: Passkey, context: Context) {
  const accounts = openAccounts(context);
  const person = await accounts.change(id, (current) => ({
    ...current,
    passkeys: [...current.passkeys.filter(({ host }) => host !== passkey.host), passkey],
    replacedAt: Date.now(),
  }));
  await accounts.endSessions(id);
  return person;
}

async function add(passkey: Passkey, { id }: Person, context: Context) {
  const person = await openAccounts(context).change(id, (current) => {
    if (current.passkeys.length >= MAX_PASSKEYS) {
      throw new Refused(409, `${MAX_PASSKEYS} passkeys is the most. Please remove one first.`);
    }
    return { ...current, passkeys: [...current.passkeys, passkey] };
  });
  if (!person) throw new Refused(401, "Please sign in.");
  await record(context, { who: person.name, did: "added a passkey" });
  const whose = id === OWNER_ID ? "your" : `${person.name}'s`;
  await warnMe(`A passkey was added to ${whose} account.`, context);
  return person;
}
