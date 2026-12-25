/** Who's counted at all. Both counters ask here, so nobody is left out of one and not the other. */
import type { Context } from "@netlify/functions";
import { isSameOrigin, whoIs } from "../accounts/auth.ts";
import { saysNo } from "./remembered.ts";

/** Netlify labels each request. Scripted browsers and crawlers aren't readers, and nor is anyone who works here. */
export async function isCounted(request: Request, context: Context) {
  const kind = request.headers.get("netlify-agent-category") ?? "browser";
  if (!kind.startsWith("browser") || !isSameOrigin(request) || saysNo(request)) return false;
  return !(await whoIs(request, context));
}
