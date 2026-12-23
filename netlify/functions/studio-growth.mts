/**
 * How my audience grows, on the site and elsewhere. Only for me.
 *
 *   GET    /api/studio/growth?days=90             the whole site
 *   GET    /api/studio/growth?days=90&page=/x/    one page
 *   POST   /api/studio/growth    { entries?, shares? }    numbers I typed in or took from an export
 *   POST   /api/studio/growth    { check: true }          asks every source that's set up now
 *   POST   /api/studio/growth    { connect: "linkedin" }  gives the address where I allow that
 *   DELETE /api/studio/growth    { share }                removes a post from elsewhere
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import type { Me } from "../lib/accounts/auth.ts";
import { collect } from "../lib/growth/collect.ts";
import { Entry, openGrowth, Problem, Share } from "../lib/growth/growth.ts";
import { describeGrowth, GrowthRequest } from "../lib/growth/report.ts";
import { fail, reply } from "../lib/http/reply.ts";
import { linkedInConnectUrl } from "../lib/growth/social.ts";
import { mustBeOwner, signedInOnly } from "../lib/accounts/studio.ts";

export const config: Config = { path: "/api/studio/growth" };

const Added = z.object({
  connect: z.literal("linkedin").optional(),
  check: z.boolean().default(false),
  entries: z.array(Entry).max(1000).default([]), // an export has up to a year of days
  shares: z.array(Share).max(200).default([]),
});
const Removed = z.object({ share: z.string().regex(/^[\da-f]{16}$/) });

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  mustBeOwner(me);
  if (request.method === "GET") {
    const query = new URL(request.url).searchParams;
    return reply(await describeGrowth(context, GrowthRequest.parse(Object.fromEntries(query))));
  }
  const growth = openGrowth(context);
  if (request.method === "POST") {
    const { check, connect, entries, shares } = Added.parse(await request.json());
    if (connect) {
      try {
        return reply({ url: await linkedInConnectUrl() });
      } catch (error) {
        if (error instanceof Problem) return fail(400, error.message);
        throw error;
      }
    }
    if (entries.length) await growth.enter(entries);
    if (shares.length) await growth.addShares(shares);
    if (check) await collect(context);
    return reply({ ok: true });
  }
  if (request.method === "DELETE") {
    await growth.removeShare(Removed.parse(await request.json()).share);
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});
