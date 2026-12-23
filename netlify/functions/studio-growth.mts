/**
 * How my audience grows, on the site and elsewhere. Only for me.
 *
 *   GET    /api/studio/growth?days=90             the whole site
 *   GET    /api/studio/growth?days=90&page=/x/    one page
 *   POST   /api/studio/growth    { entries?, shares? }    numbers I typed in or took from an export
 *   POST   /api/studio/growth    { check: true }          asks every source that's set up now
 *   POST   /api/studio/growth    { connect: "linkedin" }  gives the address where I allow that. Or "search"
 *   POST   /api/studio/growth    { allowed }              what Google sent me back with, once I have
 *   DELETE /api/studio/growth    { share }                removes a post from elsewhere
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import type { Me } from "../lib/accounts/auth.ts";
import { mustBeOwner, signedInOnly } from "../lib/accounts/studio.ts";
import { Fixable } from "../lib/fixable.ts";
import { collect } from "../lib/growth/collect.ts";
import { Entry, openGrowth, Share } from "../lib/growth/growth.ts";
import { describeGrowth, GrowthRequest } from "../lib/growth/report.ts";
import { finishSearch, leaveForSearch } from "../lib/growth/search.ts";
import { linkedInConnectUrl } from "../lib/growth/social.ts";
import { fail, reply, withCookies } from "../lib/http/reply.ts";

export const config: Config = { path: "/api/studio/growth" };

const Added = z.object({
  connect: z.enum(["linkedin", "search"]).optional(),
  allowed: z.object({ code: z.string().max(2000), state: z.string().max(200) }).optional(),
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
    const { allowed, check, connect, entries, shares } = Added.parse(await request.json());
    try {
      if (connect === "linkedin") return reply({ url: await linkedInConnectUrl() });
      if (connect === "search") {
        const { url, cookie } = await leaveForSearch(request, context);
        return withCookies(reply({ url }), cookie);
      }
      if (allowed) {
        return withCookies(reply({ ok: true }), await finishSearch(request, context, allowed));
      }
    } catch (error) {
      if (error instanceof Fixable) return fail(400, error.message);
      throw error;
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
