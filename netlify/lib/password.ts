/**
 * My password, GUESTBOOK_KEY. It signs me in until I've used a passkey here and turned it off.
 * After that it does nothing, so there's nothing left to steal or guess. If I lose every passkey, a
 * new one set in Netlify works again.
 */
import { scryptSync } from "node:crypto";
import type { Context } from "@netlify/functions";
import { OWNER } from "../../src/config.ts";
import { openAccounts, OWNER_ID, type Person } from "./accounts.ts";
import { record } from "./activity.ts";
import { isPassword, type Me, ownerKey } from "./auth.ts";
import { hostOf, warnMe } from "./passkeys.ts";
import { mustBeOwner, Refused } from "./studio.ts";

/** Slow on purpose, so that a copy of the store wouldn't help anyone guess it. */
const slowHash = (host: string) => scryptSync(ownerKey()!, `password:${host}`, 32).toString("hex");

/** Whether the password still signs me in here. */
export async function worksHere(request: Request, context: Context) {
  const host = hostOf(request, context);
  return !(await openAccounts(context).isPasswordOff(host, slowHash(host)));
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
  const me = (await accounts.get(OWNER_ID)) ?? blank;
  await record(context, { who: OWNER, did: "signed in with the password" });
  if (me.passkeys.some((passkey) => passkey.host === host)) {
    await warnMe("Someone signed in with your password, though you have a passkey.", context);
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
  await openAccounts(context).turnOffPassword(host, slowHash(host));
  await record(context, { who: OWNER, did: "turned off the password" });
}
