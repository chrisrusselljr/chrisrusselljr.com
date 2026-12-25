/** Tells one AI agent from another, by what each says about itself, and gathers what it did. */
import { z } from "zod";
import { type AgentRequest as Entry, openStats, sum, type Tally } from "../stats/stats.ts";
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

const idOf = ({ agent, name, verifiedAs }: Entry | Tally) =>
  [name ?? agent, verifiedAs && "verified", name && agent].filter(Boolean).join(" / ");
const isPage = ({ used }: Entry) => used.startsWith("/");

/** Every agent in some requests, or in how often each kind was made, busiest first. */
export function listAgents(requests: (Entry | Tally)[]) {
  const groups = Map.groupBy(requests, idOf);
  return [...groups]
    .map(([id, group]) => describe(id, group))
    .sort((a, b) => b.requests - a.requests);
}

const timesOf = (requests: (Entry | Tally)[]) =>
  sum(requests.map((request) => ("times" in request ? request.times : 1)));

function describe(id: string, requests: (Entry | Tally)[]) {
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
    requests: timesOf(requests),
    lastAt: requests
      .map(({ at }) => at ?? "")
      .sort()
      .at(-1),
    used: [...uses]
      .map(([name, group]) => ({ name, count: timesOf(group) }))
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
