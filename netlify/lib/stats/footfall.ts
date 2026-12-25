/**
 * Footfall is my own counter for everything I make, in a repository of its own. It connects the pages of one
 * visit, so I can see how people move through the site. This is the only file that talks to it.
 *
 * Visitors' browsers only talk to this site, which passes on what they did. It's off until all of its
 * settings are there, and previews never send anything.
 */
import process from "node:process"; // an edge function needs it by name
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { purposeOf } from "../agents/known.ts";
import { Fixable } from "../fixable.ts";
import { isLive, type Site } from "../storage/store.ts";
import { describeVisitor } from "./device.ts";
import { TEST } from "./stats.ts";

/** What this site is called there. */
export const PRODUCT = "site";
/** Its chart is in my days. */
const TIME_ZONE = "America/New_York";
const TIMEOUT = 5000;

const Settings = z.object({
  FOOTFALL_URL: z.url({ protocol: /^https?$/ }),
  /** Can only send visits. */
  FOOTFALL_SEND_KEY: z.string().min(20),
  /** Can read and change everything there. */
  FOOTFALL_OWNER_KEY: z.string().min(20),
});
const names = Object.keys(Settings.shape) as (keyof z.infer<typeof Settings>)[];

export const isFootfallOn = () => readSettings() !== null;

/** Null unless they're all there and right, because a visitor's page must never break over this. */
function readSettings() {
  const given = Object.fromEntries(names.map((name) => [name, process.env[name]?.trim()]));
  return Settings.safeParse(given).data ?? null;
}

const Event = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["view", "did"]), name: z.string().min(1).max(200) }),
  z.object({ kind: z.enum(["seen", "left"]) }),
]);
/** What counter.js sends. Footfall checks it again. */
export const Hit = z.object({
  events: z.array(Event).min(1).max(20),
  source: z.string().max(200).optional(),
  campaign: z.string().max(200).optional(),
});
type Hit = z.infer<typeof Hit>;

/** Passes on what someone did. Their address is only used to tell which visit it belongs to. */
export async function sendVisit(request: Request, context: Context, hit: Hit) {
  if (hit.source === TEST) return;
  const { place } = describeVisitor(request, context);
  await send(request, context, { ...hit, place });
}

interface AgentVisit {
  agent: string;
  used: string;
  verifiedAs?: string | null;
  country?: string;
}

/** Passes on what an AI agent opened or used. */
export async function sendAgentVisit(
  request: Request,
  context: Pick<Context, "ip" | "deploy">,
  { agent, used, verifiedAs, country }: AgentVisit,
) {
  const why = purposeOf(agent);
  await send(request, context, {
    events: [{ kind: "view", name: used }],
    place: country,
    agent: {
      name: agent,
      why: why[0].toUpperCase() + why.slice(1),
      proof: verifiedAs ? "Its company proved it" : "Only its word for it",
    },
  });
}

async function send(
  request: Request,
  context: Pick<Context, "ip" | "deploy">,
  { place, ...hit }: Hit & { place?: string; agent?: object },
) {
  const settings = readSettings();
  if (!settings || !isLive(context) || !context.ip) return;
  const userAgent = (request.headers.get("user-agent") ?? "").slice(0, 1000);
  await ask(settings.FOOTFALL_URL, "/collect", settings.FOOTFALL_SEND_KEY, {
    product: PRODUCT,
    ...hit,
    visitor: { address: context.ip, userAgent, place },
  });
}

/** The script that runs on the site's pages. */
export async function fetchCounter() {
  const settings = readSettings();
  if (!settings) return null;
  const response = await fetch(new URL("/counter.js", settings.FOOTFALL_URL), {
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) throw new Error(`Footfall answered ${response.status}`);
  return response.text();
}

/** Asks for numbers, or changes something, as its owner. */
export async function askFootfall<T = object>(path: string, body: object): Promise<T> {
  const settings = readSettings();
  if (!settings) throw new Fixable("Footfall isn't set up yet. docs/stats.md has the steps.");
  const response = await ask(settings.FOOTFALL_URL, path, settings.FOOTFALL_OWNER_KEY, body);
  return response.json() as Promise<T>;
}

/** Shows on Footfall's chart when a post first went up. */
export async function markPost(site: Site, title: string, at: string) {
  if (!isFootfallOn() || !isLive(site)) return false;
  const day = new Date(at).toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
  await askFootfall("/api/marks", { product: PRODUCT, day, name: title.slice(0, 60) });
  return true;
}

async function ask(base: string, path: string, key: string, body: object) {
  let response: Response;
  try {
    response = await fetch(new URL(path, base), {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch {
    throw new Fixable("Footfall didn't answer. Please try again in a minute.");
  }
  if (response.ok) return response;
  // Only a mistake in the question is explained there in words that help here.
  const { problem } = (await response.json().catch(() => ({}))) as { problem?: string };
  throw new Fixable(
    response.status === 400 && problem ? problem : `Footfall answered ${response.status}.`,
  );
}
