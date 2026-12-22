/** Shared by the studio's functions: sign-in checks, and turning mistakes into replies. */
import type { Context } from "@netlify/functions";
import { ZodError } from "zod";
import { isSameOrigin, isSignedIn } from "./auth.ts";
import { PostError } from "./posts.ts";
import { fail } from "./reply.ts";

type Handler = (request: Request, context: Context) => Promise<Response>;

/** Wraps a function so that it only runs for me, from this site's own pages. */
export function ownerOnly(handler: Handler): Handler {
  return async (request, context) => {
    if (!isSignedIn(request, context)) return fail(401, "Please sign in.");
    if (request.method !== "GET" && !isSameOrigin(request)) return fail(403, "Not allowed.");
    try {
      return await handler(request, context);
    } catch (error) {
      if (error instanceof PostError) return fail(409, error.message);
      if (error instanceof ZodError) return fail(400, error.issues[0].message);
      throw error;
    }
  };
}
