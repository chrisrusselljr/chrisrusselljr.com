/** Tells one AI agent from another, by what each says about itself, and gathers what it did. */
import { z } from "zod";
import { type AgentRequest as Entry, openStats } from "../stats/stats.ts";
import type { Site } from "../storage/store.ts";
import { purposeOf } from "./known.ts";

export const AgentRequest = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  agent: z.string().min(1).max(200),
});

/** How sure I can be about who an agent is. */
type Identity =
  /** Its company signed the request. */
  | "verified"
  /** It took a name with its token, and nobody else can use that name. */
  | "named itself"
  /** Only what it calls itself, which anyone could copy. */
  | "claimed";

const idOf = ({ agent, name, verifiedAs }: Entry) =>
  [name ?? agent, verifiedAs && "verified", name && agent].filter(Boolean).join(" / ");
const isPage = ({ used }: Entry) => used.startsWith("/");

/** Every agent in some requests, busiest first. */
export function listAgents(requests: Entry[]) {
  const groups = Map.groupBy(requests, idOf);
  return [...groups]
    .map(([id, group]) => describe(id, group))
    .sort((a, b) => b.requests - a.requests);
}

function describe(id: string, requests: Entry[]) {
  const { agent, name, verifiedAs } = requests[0];
  const identity: Identity = verifiedAs ? "verified" : name ? "named itself" : "claimed";
  const uses = Map.groupBy(requests, ({ used }) => used);
  return {
    id,
    agent: name ?? agent,
    /** The assistant it runs on, when it has a name of its own. */
    runsOn: name && agent,
    identity,
    verifiedAs,
    purpose: purposeOf(agent),
    requests: requests.length,
    lastAt: requests
      .map(({ at }) => at ?? "")
      .sort()
      .at(-1),
    used: [...uses]
      .map(([name, { length }]) => ({ name, count: length }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20),
  };
}

/** Everything one agent did, newest first, or null if it hasn't been here. */
export async function agentHistory(site: Site, days: number, id: string) {
  const all = await openStats(site).readAgents(days);
  const requests = all.filter((request) => idOf(request) === id);
  if (!requests.length) return null;
  const actions = requests
    .map(({ agent: _agent, name: _name, verifiedAs: _verifiedAs, ...action }) => ({
      ...action,
      kind: isPage(action as Entry) ? ("page" as const) : ("tool" as const),
    }))
    .sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  return { ...describe(id, requests), actions: actions.slice(0, 500) };
}
/** Deletes everything one agent did. */
export const forgetAgent = (site: Site, id: string) =>
  openStats(site).forgetAgents((request) => idOf(request) === id);

export type AgentHistory = NonNullable<Awaited<ReturnType<typeof agentHistory>>>;
