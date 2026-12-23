/** Shared by the studio's functions: who may do what, and turning mistakes into replies. */
import type { Context } from "@netlify/functions";
import { OWNER } from "../../../src/config.ts";
import { ZodError } from "zod";
import { type Right, rightsOf } from "./accounts.ts";
import { isSameOrigin, type Me, whoIs } from "./auth.ts";
import { CommentError } from "../comments/comments.ts";
import { LaunchError } from "../launches/launches.ts";
import { PostError } from "../posts/posts.ts";
import { Rejected } from "../visitors/submissions.ts";
import { fail, reply } from "../http/reply.ts";

type Handler = (request: Request, context: Context) => Promise<Response>;
type SignedInHandler = (request: Request, context: Context, me: Me) => Promise<Response>;

/** Something isn't allowed. The message is shown as it is. */
export class Refused extends Error {
  readonly status: number;
  /** Set when using a passkey again would make it allowed. The studio then asks for it. */
  readonly confirm: boolean;

  constructor(status: number, message: string, confirm = false) {
    super(message);
    this.status = status;
    this.confirm = confirm;
  }
}

/** Turns the mistakes people can fix into replies. */
export function refusals(handler: Handler): Handler {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (error) {
      if (error instanceof Refused) {
        const { message, status, confirm } = error;
        return reply(confirm ? { error: message, confirm } : { error: message }, status);
      }
      if ([CommentError, LaunchError, PostError].some((kind) => error instanceof kind))
        return fail(409, (error as Error).message);
      if (error instanceof Rejected) return fail(error.status, error.message);
      if (error instanceof ZodError) return fail(400, error.issues[0].message);
      throw error;
    }
  };
}

/** Wraps a function so that it only runs for someone signed in, from this site's own pages. */
export function signedInOnly(handler: SignedInHandler): Handler {
  return refusals(async (request, context) => {
    const me = await whoIs(request, context);
    if (!me) return fail(401, "Please sign in.");
    if (request.method !== "GET" && !isSameOrigin(request)) return fail(403, "Not allowed.");
    return handler(request, context, me);
  });
}

export function mustHave({ person }: Me, right: Right) {
  if (!rightsOf(person).includes(right))
    throw new Refused(403, `Ask ${OWNER} to do that. You can write drafts.`);
}

/** For deciding who gets in. */
export function mustBeOwner({ person }: Me) {
  if (person.role !== "owner") throw new Refused(403, `Only ${OWNER} can do that.`);
}

/** For anything that lets someone or something in. A borrowed, unlocked laptop isn't enough. */
export function mustBeFresh({ isFresh, person }: Me) {
  if (isFresh) return;
  if (!person.passkeys.length) throw new Refused(403, "Please sign out, then in again first.");
  throw new Refused(403, "Please use your passkey to confirm it's you.", true);
}
