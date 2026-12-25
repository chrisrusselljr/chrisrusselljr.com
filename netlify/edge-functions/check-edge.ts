/** Temporary, for a preview only: which address an edge function sees when something is sent. */
import type { Config, Context } from "@netlify/edge-functions";

export const config: Config = { path: "/api/check-edge", method: ["GET", "POST"] };

export default (request: Request, context: Context) =>
  Response.json({ ip: context.ip, header: request.headers.get("x-nf-client-connection-ip") });
