/**
 * My password, GUESTBOOK_KEY. It signs me in until I've used a passkey here and turned it off.
 * After that it does nothing, so there's nothing left to steal or guess, though I can turn it back
 * on with a passkey. If I lose every passkey, a new one set in Netlify works again.
 */
import { scryptSync } from "node:crypto";
import type { Context } from "@netlify/functions";
import { OWNER } from "../../../src/config.ts";
import { openAccounts, OWNER_ID, type Person } from "./accounts.ts";
import { record, warnMe } from "./activity.ts";
import { isPassword, type Me, ownerKey } from "./auth.ts";
import { hostOf } from "./passkeys.ts";
import { mustBeOwner, Refused } from "./studio.ts";

/** Slow on purpose, so that a copy of the store wouldn't help anyone guess it. */
const slowHash = (host: string) => scryptSync(ownerKey()!, `password:${host}`, 32).toString("hex");

/** Whether the password still signs me in here. */
export async function worksHere(request: Request, context: Context) {
  const host = hostOf(request, context);
  return !(await openAccounts(context).findPassword(host, slowHash(host)))?.isOff;
}

/** Checks the password, and returns my account, which starts here if it's new. */
export async function usePassword(request: Request, given: unknown, context: Context) {
  const host = hostOf(request, context);
  if (!isPassword(given)) throw new Refused(401, "That password isn't right.");
  if (!(await worksHere(request, context))) {
    throw new Refused(
      403,
      "The password is turned off, so please use a passkey. If you've lost them all, set a new " +
        "GUESTBOOK_KEY in Netlify, deploy again, and use that here.",
    );
  }

  const accounts = openAccounts(context);
  const createdAt = new Date().toISOString();
  const blank: Person = { id: OWNER_ID, name: OWNER, role: "owner", createdAt, passkeys: [] };
  await accounts.add(blank); // does nothing when I'm already there
  await accounts.usedPassword(host, slowHash(host));
  const me = (await accounts.get(OWNER_ID)) ?? blank;
  await record(context, { who: OWNER, did: "signed in with the password" });
  if (me.passkeys.some((passkey) => passkey.host === host)) {
    await warnMe(
      "Someone signed in with your password, though you have a passkey. If that was you because " +
        "you lost one, remove it at /studio/account/ right away.",
      context,
    );
  }
  return me;
}

/** Only once I've signed in with a passkey, which proves I don't need the password. */
export async function turnOff(request: Request, me: Me, context: Context) {
  mustBeOwner(me);
  if (!me.person.passkeys.length) throw new Refused(409, "Please add a passkey first.");
  if (me.by !== "passkey") {
    throw new Refused(403, "Please sign in with a passkey first, to be sure that it works.", true);
  }
  const host = hostOf(request, context);
  const accounts = openAccounts(context);
  // Otherwise whoever has a passkey I lost could turn off the new password before I've used it.
  if (!(await accounts.findPassword(host, slowHash(host)))) {
    throw new Refused(409, "Please sign in with the new password once before turning it off.");
  }
  await accounts.switchPassword(host, slowHash(host), true);
  await record(context, { who: OWNER, did: "turned off the password" });
}

/** Takes a passkey, like turning it off, so a session that used the password can't keep it on. */
export async function turnOn(request: Request, me: Me, context: Context) {
  mustBeOwner(me);
  if (me.by !== "passkey") throw new Refused(403, "Please use a passkey to turn it on.", true);
  // Leaves a new password alone. Its first use has to end what the old one signed.
  if (await worksHere(request, context)) return;
  const host = hostOf(request, context);
  await openAccounts(context).switchPassword(host, slowHash(host), false);
  await record(context, { who: OWNER, did: "turned the password back on" });
  await warnMe("The password was turned back on, so it can be used to sign in again.", context);
}
