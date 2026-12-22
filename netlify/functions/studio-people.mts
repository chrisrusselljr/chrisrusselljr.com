/**
 * Who can sign in. Only for me.
 *
 *   GET    /api/studio/people                  everyone, unused invites, and what's been done
 *   POST   /api/studio/people                  { name, role }, makes an invite link
 *   PUT    /api/studio/people/:id              { role }
 *   POST   /api/studio/people/:id              makes a link to replace lost passkeys
 *   DELETE /api/studio/people/:id              remove someone, with everything they connected
 *   DELETE /api/studio/people/:id?invite       cancel an invite
 */
import { randomUUID } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { type Invite, openAccounts, OWNER_ID } from "../lib/accounts.ts";
import { listActivity, record } from "../lib/activity.ts";
import { hashOf, type Me, newSecret } from "../lib/auth.ts";
import { openConnections } from "../lib/connections.ts";
import { fail, reply } from "../lib/reply.ts";
import { mustBeFresh, mustBeOwner, Refused, signedInOnly } from "../lib/studio.ts";
import { tidyLine } from "../lib/submissions.ts";

export const config: Config = { path: ["/api/studio/people", "/api/studio/people/:id"] };

const INVITE_DAYS = 3;

const RoleChange = z.object({ role: z.enum(["admin", "writer"]) }); // there's only one owner
const NewPerson = RoleChange.extend({
  name: z.string().transform(tidyLine).pipe(z.string().min(1, "Who is it for?").max(60)),
});

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  mustBeOwner(me);
  const accounts = openAccounts(context);
  const connections = openConnections(context);
  const { id } = context.params;
  const { origin, searchParams } = new URL(request.url);
  const did = (what: string) => record(context, { who: me.person.name, did: what });

  /** The secret comes after the #, which browsers never send, so it stays out of every log. */
  async function makeLink(invite: Omit<Invite, "expires">) {
    const secret = newSecret();
    const expires = Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000;
    await accounts.addInvite(hashOf(secret), { ...invite, expires });
    return reply({ url: `${origin}/studio/join/#${secret}`, name: invite.name, expires }, 201);
  }

  if (!id) {
    if (request.method === "GET") {
      const [people, invites, connected, activity] = await Promise.all([
        accounts.list(),
        accounts.listInvites(),
        connections.list(),
        listActivity(context),
      ]);
      return reply({
        people: people.map(({ passkeys, ...person }) => ({
          ...person,
          usedAt: passkeys
            .map(({ usedAt, createdAt }) => usedAt ?? createdAt)
            .sort()
            .at(-1),
          apps: connected.filter((connection) => connection.person === person.id),
        })),
        invites: invites.map(({ key, name, role, isReset, expires }) => {
          return { id: key, name, role, isReset, expires };
        }),
        activity,
      });
    }
    if (request.method !== "POST") return fail(405, "Not allowed.");
    const { name, role } = NewPerson.parse(await request.json());
    mustBeFresh(me);
    const taken = [...(await accounts.list()), ...(await accounts.listInvites())];
    if (taken.some((other) => other.name.toLowerCase() === name.toLowerCase())) {
      throw new Refused(409, "Someone already has that name. Add a last name or initial.");
    }
    await did(`invited ${name} as ${role === "admin" ? "an admin" : "a writer"}`);
    return makeLink({ name, role, person: randomUUID(), isReset: false });
  }

  mustBeFresh(me);
  if (request.method === "DELETE" && searchParams.has("invite")) {
    await accounts.removeInvite(id);
    await did("canceled an invite");
    return reply({ ok: true });
  }

  // My own account can't be changed here, so I can't lock myself out.
  const person = id === OWNER_ID ? null : await accounts.get(id);
  if (!person) return fail(404, "There's nobody like that here.");
  const { name } = person;

  switch (request.method) {
    case "PUT": {
      const { role } = RoleChange.parse(await request.json());
      await accounts.change(id, (current) => ({ ...current, role }));
      await did(`made ${name} ${role === "admin" ? "an admin" : "a writer"}`);
      return reply({ ok: true });
    }

    case "POST":
      await did(`made a new sign-in link for ${name}`);
      return makeLink({ name, role: person.role, person: id, isReset: true });

    case "DELETE": {
      await accounts.remove(id); // first, because everything else stops working without it
      const [apps, invites] = await Promise.all([connections.list(id), accounts.listInvites()]);
      await Promise.all([
        ...apps.map((app) => connections.remove(app.id)),
        ...invites
          .filter((invite) => invite.person === id)
          .map(({ key }) => accounts.removeInvite(key)),
      ]);
      await did(`removed ${name}`);
      return reply({ ok: true });
    }

    default:
      return fail(405, "Not allowed.");
  }
});
