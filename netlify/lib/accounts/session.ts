/**
 * Signs people in to the studio, and out again. All of it shares the strict limit in submit.mts.
 *
 *   POST   { passkey }       sign in
 *   POST   { password }      sign me in, until I turn my password off
 *   POST   { invite }        start joining with a link I sent. Returns what the device needs
 *   POST   { newPasskey }    finish joining, and sign in
 *   DELETE                   sign out
 */
import type { Context } from "@netlify/functions";
import type { Person, Way } from "./accounts.ts";
import { endSession, isSameOrigin, ownerKey, startSession } from "./auth.ts";
import { readJson } from "../http/body.ts";
import { askToJoin, savePasskey, usePasskey } from "./passkeys.ts";
import { usePassword } from "./password.ts";
import { fail, reply, withCookies } from "../http/reply.ts";
import { refusals } from "./studio.ts";

const MAX_LENGTH = 20_000;

export const session = refusals(async (request, context) => {
  if (!isSameOrigin(request)) return fail(403, "Not allowed.");
  if (request.method === "DELETE") {
    return withCookies(reply({ ok: true }), await endSession(request, context));
  }
  if (request.method !== "POST") return fail(405, "Not allowed.");
  if (!ownerKey()) return fail(503, "Set GUESTBOOK_KEY to at least 12 characters first.");

  const body = (await readJson(request, MAX_LENGTH)) ?? {};
  if (body.passkey) {
    const person = await usePasskey(request, body.passkey, context);
    return signIn(person, request, context, "passkey", body.passkey.id);
  }
  if (body.newPasskey) {
    const person = await savePasskey(request, body.newPasskey, context);
    return signIn(person, request, context, "passkey", body.newPasskey.id);
  }
  if (typeof body.invite === "string") {
    const { cookie, ...asked } = await askToJoin(request, body.invite, context);
    return withCookies(reply(asked), cookie);
  }
  const me = await usePassword(request, body.password, context);
  return signIn(me, request, context, "password");
});

/** Signing in again replaces the session, so an older one can't be left behind. */
async function signIn(
  person: Person,
  request: Request,
  context: Context,
  by: Way,
  passkey?: string,
) {
  await endSession(request, context);
  const { name, role } = person;
  return withCookies(
    reply({ me: { name, role } }),
    await startSession(person, context, by, passkey),
  );
}
