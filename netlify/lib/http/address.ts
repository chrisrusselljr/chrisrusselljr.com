/**
 * The network address of whoever sent a request. Daily limits need it, and so does telling visits apart.
 *
 * When something is sent, Netlify runs the edge functions and then sends the request to the function
 * again. So context.ip is the address of one of Netlify's own servers, and everyone behind that server
 * looks like one person. Edge functions see the right one, so edge-functions/pass-address.ts puts it in
 * a header.
 */
import type { Context } from "@netlify/functions";

export const ADDRESS_HEADER = "x-visitor-address";

/** The same context, with the visitor's own address. */
export function withAddress(request: Request, context: Context): Context {
  // The edge function replaces whatever a visitor put there, but it only runs for POST.
  const address = request.method === "POST" && request.headers.get(ADDRESS_HEADER);
  return address ? { ...context, ip: address } : context;
}
