/** Tells functions the address of whoever sent something. netlify/lib/http/address.ts says why. */
import type { Config, Context } from "@netlify/edge-functions";
import { ADDRESS_HEADER } from "../lib/http/address.ts";

export const config: Config = {
  // Every function that uses withAddress. tests/address.test.ts checks that none is missing.
  path: [
    "/agents/mcp",
    "/api/agents/*",
    "/api/footfall",
    "/api/guestbook/sign",
    "/api/message",
    "/api/reader",
    "/api/reply",
    "/api/subscribe",
  ],
  method: "POST",
  onError: "bypass",
};

export default function passAddress(request: Request, context: Context) {
  const headers = new Headers(request.headers);
  headers.set(ADDRESS_HEADER, context.ip);
  return context.next(new Request(request, { headers }));
}
