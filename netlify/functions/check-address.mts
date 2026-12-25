/** Temporary, for a preview only: shows the caller which address the site goes by. */
import type { Config, Context } from "@netlify/functions";
import { withAddress } from "../lib/http/address.ts";

export const config: Config = { path: "/api/agents/check" };

export default async (request: Request, context: Context) =>
  Response.json({
    netlifySays: context.ip,
    weUse: withAddress(request, context).ip,
    length: (await request.text()).length,
  });
