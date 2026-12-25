/**
 * Lets visitors' browsers talk to this site alone, and passes on what they did to Footfall.
 *
 *   GET  /api/footfall    the script that counts, from Footfall
 *   POST /api/footfall    what it saw
 *
 * Posting answers 204 whatever happens, because nobody is waiting for the answer.
 */
import type { Config, Context } from "@netlify/functions";
import { withAddress } from "../lib/http/address.ts";
import { fail } from "../lib/http/reply.ts";
import { readJson } from "../lib/http/body.ts";
import { isCounted } from "../lib/stats/counted.ts";
import { fetchCounter, Hit, sendVisit } from "../lib/stats/footfall.ts";

const MAX_LENGTH = 10_000;

export const config: Config = { path: "/api/footfall", method: ["GET", "POST"] };

export default async function footfall(request: Request, context: Context): Promise<Response> {
  try {
    if (request.method === "GET") return await script();
    if (await isCounted(request, context)) {
      const hit = Hit.safeParse(await readJson(request, MAX_LENGTH));
      if (hit.success) await sendVisit(request, withAddress(request, context), hit.data);
    }
  } catch (error) {
    console.warn("Couldn't reach Footfall:", (error as Error).message);
    if (request.method === "GET") return fail(502, "The counter isn't there right now.");
  }
  return new Response(null, { status: 204 });
}

async function script() {
  const counter = await fetchCounter();
  if (!counter) return fail(404, "There's no counter here.");
  return new Response(counter, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "Netlify-CDN-Cache-Control": "public, durable, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
