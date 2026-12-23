/** What everything a stranger can send has in common: it's JSON, and a refusal says what to do. */
import { readJson } from "../http/body.ts";
import { fail, reply } from "../http/reply.ts";
import { Rejected } from "./submissions.ts";

/** Far more than any form can hold. */
const MAX_BODY = 20_000;

export type Body = Record<string, unknown>;

/** Answers with what `accept` gives, or with why it was turned away, in the words `explain` picks. */
export async function receive(
  request: Request,
  accept: (body: Body) => Promise<object>,
  explain = (error: Rejected) => error.message,
) {
  if (request.method !== "POST") return fail(405, "Not allowed.");

  // Browsers won't send JSON here from another site, so only this site's forms can post.
  const isJson = request.headers.get("content-type")?.startsWith("application/json");
  const body = isJson && (await readJson(request, MAX_BODY));
  if (!body || typeof body !== "object")
    return fail(400, "Something was missing. Please try again.");

  try {
    return reply(await accept(body), 201);
  } catch (error) {
    if (!(error instanceof Rejected)) throw error;
    const response = fail(error.status, explain(error));
    if (error.retryAfter) response.headers.set("Retry-After", String(error.retryAfter));
    return response;
  }
}
