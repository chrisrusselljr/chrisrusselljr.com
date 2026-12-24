/**
 * Who and what can get in, for an app that I've let see it. It's only for reading: changing any of it
 * takes me, a browser and my passkey, so nobody can do it by tricking an app. Nothing here lets
 * anyone in either. There are no links, tokens, keys, hashes or addresses, only names and dates.
 */
import type { Context } from "@netlify/functions";
import { openAccounts, type Person, rightsOf } from "./accounts.ts";
import { listActivity } from "./activity.ts";
import { openConnections } from "./connections.ts";
import { hostOf } from "./passkeys.ts";
import { worksHere } from "./password.ts";

export async function describeAccess(origin: string, context: Context) {
  const request = new Request(origin);
  const host = hostOf(request, context);
  const accounts = openAccounts(context);
  const [passwordWorks, people, invites, connections, activity] = await Promise.all([
    worksHere(request, context),
    accounts.list(),
    accounts.listInvites(),
    openConnections(context).list(),
    listActivity(context),
  ]);
  const iso = (time: number) => new Date(time).toISOString();

  /** What each can do now, which is never more than its person can. */
  const appsOf = (person: Person) =>
    connections
      .filter((connection) => connection.person === person.id)
      .map(({ app, can, createdAt, expires }) => ({
        name: app,
        kind: expires ? "access token" : "app",
        can: ["read", ...rightsOf(person).filter((right) => can.includes(right))],
        createdAt,
        ...(expires && { endsAt: iso(expires), hasEnded: expires <= Date.now() }),
      }));

  return {
    password: { works: passwordWorks },
    people: people.map((person) => ({
      name: person.name,
      role: person.role,
      since: person.createdAt,
      passkeys: person.passkeys
        .filter((passkey) => passkey.host === host)
        .map(({ name, label, createdAt, usedAt }) => ({
          name,
          label,
          addedAt: createdAt,
          lastUsedAt: usedAt,
        })),
      apps: appsOf(person),
    })),
    openInvites: invites.map(({ name, role, isReset, expires }) => ({
      name,
      role,
      for: isReset ? "replacing lost passkeys" : "joining",
      endsAt: iso(expires),
    })),
    recentActivity: activity.map(({ at, who, via, did }) => ({ at, who, via, did })),
  };
}
