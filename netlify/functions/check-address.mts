/** Temporary, for a preview only: shows the caller which of their own addresses reach a function. */
import type { Config, Context } from "@netlify/functions";

export const config: Config = { path: "/api/check-address" };

export default (request: Request, context: Context) =>
  Response.json({
    contextIp: context.ip,
    headers: Object.fromEntries(
      [...request.headers].filter(([name]) => /ip$|forward|^via$|client/.test(name)),
    ),
  });
