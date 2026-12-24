/**
 * Someone's own account, and the first step of signing in to it.
 *
 *   GET    /api/studio/challenge              what a device needs to sign in. The only open one
 *   GET    /api/studio/account                who I am here, how I signed in, and my passkeys
 *   POST   /api/studio/account/passkeys       start adding a passkey, or { newPasskey } to finish
 *   PUT    /api/studio/account/passkeys       { id, name }, names one
 *   DELETE /api/studio/account/passkeys       { id }, removes one
 *   PUT    /api/studio/account/password       turn my password back on
 *   DELETE /api/studio/account/password       turn my password off, now that I have a passkey
 *   DELETE /api/studio/account/sessions       sign out everywhere else
 *
 * The rest of signing in is in lib/accounts/session.ts, under a stricter limit.
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { openAccounts, type Person } from "../lib/accounts/accounts.ts";
import { record } from "../lib/accounts/activity.ts";
import { endOtherSessions, type Me, ownerKey } from "../lib/accounts/auth.ts";
import { readJson } from "../lib/http/body.ts";
import { askForPasskey, askToAdd, namePasskey, savePasskey } from "../lib/accounts/passkeys.ts";
import { turnOff, turnOn, worksHere } from "../lib/accounts/password.ts";
import { fail, reply, withCookies } from "../lib/http/reply.ts";
import { mustBeFresh, refusals, Refused, signedInOnly } from "../lib/accounts/studio.ts";

export const config: Config = {
  path: ["/api/studio/challenge", "/api/studio/account", "/api/studio/account/:part"],
};

const MAX_LENGTH = 20_000;

const Naming = z.object({ id: z.string(), name: z.string().trim().max(40) });

export default refusals(async (request: Request, context: Context) => {
  if (new URL(request.url).pathname !== "/api/studio/challenge") return account(request, context);
  if (request.method !== "GET") return fail(405, "Not allowed.");
  if (!ownerKey()) return fail(503, "Set GUESTBOOK_KEY to at least 12 characters first.");
  const { options, cookie } = await askForPasskey(request, context);
  return withCookies(reply({ options }), cookie);
});

const account = signedInOnly(async (request, context, me: Me) => {
  const { person } = me;
  switch ([request.method, context.params.part].filter(Boolean).join(" ")) {
    case "GET":
      return reply({
        ...describe(person),
        signedInWith: { by: me.by, passkey: me.passkey },
        // Only I have one, and it stays on until I've shown that I don't need it.
        password: person.role === "owner" ? await passwordState(request, context) : null,
      });

    case "POST passkeys": {
      mustBeFresh(me);
      const body = await readJson(request, MAX_LENGTH);
      if (body?.newPasskey) {
        return reply(describe(await savePasskey(request, body.newPasskey, context, person)));
      }
      const { options, cookie } = await askToAdd(request, person, context);
      return withCookies(reply({ options }), cookie);
    }

    // It lets nobody in, so it doesn't need a fresh passkey.
    case "PUT passkeys": {
      const { id, name } = Naming.parse(await readJson(request, MAX_LENGTH));
      return reply(describe(await namePasskey(person, id, name, context)));
    }

    case "DELETE passkeys": {
      mustBeFresh(me);
      const { id } = z.object({ id: z.string() }).parse(await readJson(request, MAX_LENGTH));
      const host = person.passkeys.find((passkey) => passkey.id === id)?.host;
      await openAccounts(context).change(person.id, (current) => {
        const passkeys = current.passkeys.filter((passkey) => passkey.id !== id);
        if (!passkeys.some((passkey) => passkey.host === host)) {
          throw new Refused(409, "That's your only passkey here. Add another before removing it.");
        }
        return { ...current, passkeys };
      });
      await endOtherSessions(request, context); // it may have been lost, and still signed in
      await record(context, { who: person.name, did: "removed a passkey" });
      return reply({ ok: true });
    }

    case "DELETE password":
      mustBeFresh(me);
      await turnOff(request, me, context);
      await endOtherSessions(request, context); // some may have used it
      return reply({ ok: true });

    case "PUT password":
      mustBeFresh(me);
      await turnOn(request, me, context);
      return reply({ ok: true });

    case "DELETE sessions":
      await endOtherSessions(request, context);
      await record(context, { who: person.name, did: "signed out everywhere else" });
      return reply({ ok: true });

    default:
      return fail(405, "Not allowed.");
  }
});

const passwordState = async (request: Request, context: Context) =>
  (await worksHere(request, context)) ? "on" : "off";

const describe = ({ name, role, passkeys }: Person) => ({
  me: { name, role },
  passkeys: passkeys.map(({ id, label, name, host, createdAt, usedAt }) => {
    return { id, label, name, host, createdAt, usedAt };
  }),
});
