/** Uses and makes passkeys in the browser. netlify/lib/accounts/passkeys.ts checks them. */
import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import type { Role, Way } from "../../netlify/lib/accounts/accounts";
import { setRole } from "../scripts/owner";
import { FORMS, startEarly } from "../scripts/start-early";
import { call } from "./api";

export interface SignedIn {
  me: { name: string; role: Role };
}
export interface Passkey {
  id: string;
  /** What kind it is. */
  label: string;
  /** What I call it, once I've named it. */
  name?: string;
  host: string;
  createdAt: string;
  usedAt?: string;
}
export interface Account extends SignedIn {
  passkeys: Passkey[];
  /** How this browser signed in. An older session doesn't say which passkey it was. */
  signedInWith: { by: Way; passkey?: string };
  /** Whether my password works. Nobody else has one. */
  password: "on" | "off" | null;
}
/** What the server wants a new passkey to be. */
export interface NewPasskey {
  options: PublicKeyCredentialCreationOptionsJSON;
}

export async function signIn() {
  startEarly(FORMS); // it checks the passkey, and is ready by the time the device has one
  const { options } = await call<{ options: PublicKeyCredentialRequestOptionsJSON }>(
    "GET",
    "challenge",
  );
  const passkey = await explain(() => startAuthentication({ optionsJSON: options }));
  return remember(await call<SignedIn>("POST", "session", { passkey }));
}

/** Makes the passkey that joining asked for, and signs in with it. */
export async function finishJoining({ options }: NewPasskey) {
  const newPasskey = await explain(() => startRegistration({ optionsJSON: options }));
  return remember(await call<SignedIn>("POST", "session", { newPasskey }));
}

/** Returns the new one's id. */
export async function addPasskey() {
  const { options } = await call<NewPasskey>("POST", "account/passkeys");
  const newPasskey = await explain(() => startRegistration({ optionsJSON: options }));
  await call("POST", "account/passkeys", { newPasskey });
  return newPasskey.id;
}

export const nameOf = ({ name, label }: Passkey) => name ?? label;

/** One made on a preview only works there, so it isn't a way in here. */
export const passkeysHere = ({ passkeys }: Account) =>
  passkeys.filter(({ host }) => `.${location.hostname}`.endsWith(`.${host}`));

function remember(answer: SignedIn) {
  setRole(answer.me.role);
  return answer;
}

/** Browsers report all of this in their own words, and mostly not helpfully. */
async function explain<T>(action: () => Promise<T>) {
  if (!window.PublicKeyCredential) {
    throw new Error("This browser can’t use passkeys. Please try a newer one.");
  }
  try {
    return await action();
  } catch (error) {
    const { name, cause } = error as Error;
    if (name === "InvalidStateError" || (cause as Error)?.name === "InvalidStateError") {
      throw new Error("This device already has a passkey here.");
    }
    if (name === "NotAllowedError" || name === "AbortError") {
      throw new Error("No passkey was used. Please try again.");
    }
    throw error;
  }
}
