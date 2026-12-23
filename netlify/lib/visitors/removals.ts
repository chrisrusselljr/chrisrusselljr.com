/**
 * Deletes a guestbook note or a reply, for whoever may. I and other admins can delete anything, and
 * it's kept for 30 days in case that was a mistake. A visitor who signed in with Google can delete
 * what they wrote themselves, and then nothing of it is kept.
 */
import type { Context } from "@netlify/functions";
import { OWNER } from "../../../src/config.ts";
import { rightsOf } from "../accounts/accounts.ts";
import { record } from "../accounts/activity.ts";
import { isSameOrigin, whoIs } from "../accounts/auth.ts";
import { readJson } from "../http/body.ts";
import { fail, reply } from "../http/reply.ts";
import { whichVisitor } from "./google.ts";

interface Written {
  remove(id: string): Promise<unknown>;
  erase(id: string): Promise<unknown>;
  listOwned(account: string): Promise<string[]>;
}

export async function removeWritten(
  request: Request,
  context: Context,
  store: Written,
  what: "guestbook note" | "reply",
) {
  const [me, visitor] = await Promise.all([
    whoIs(request, context),
    whichVisitor(request, context),
  ]);
  if (!me && !visitor) return fail(401, "Please sign in first.");
  if (!isSameOrigin(request)) return fail(403, "Not allowed.");
  const id = (await readJson(request, 1000))?.id;
  if (typeof id !== "string") return fail(400, `Which ${what}?`);

  if (me && rightsOf(me.person).includes("moderate")) {
    await store.remove(id);
    await record(context, { who: me.person.name, did: `deleted a ${what}` });
    return reply({ ok: true });
  }
  // By the account and not the name, because anyone can have the same name.
  if (visitor && (await store.listOwned(visitor.account)).includes(id)) {
    await store.erase(id);
    return reply({ ok: true });
  }
  return fail(403, me ? `Ask ${OWNER} to do that.` : "You can only delete what you wrote.");
}
