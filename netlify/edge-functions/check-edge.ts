/** Temporary, for a preview only: passes on the address that an edge function sees. */
import type { Config, Context } from "@netlify/edge-functions";

export const config: Config = {
  path: ["/api/*", "/mcp"],
  method: ["POST", "PUT", "PATCH", "DELETE"],
  onError: "bypass",
};

export default (request: Request, context: Context) => {
  const headers = new Headers(request.headers);
  headers.set("x-visitor-address", context.ip);
  return context.next(new Request(request, { headers }));
};
