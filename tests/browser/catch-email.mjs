/** Loaded into the local server by Playwright, so that no test can send a real email. */
import { appendFileSync } from "node:fs";

const realFetch = globalThis.fetch;

globalThis.fetch = async (input, options) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith("https://api.resend.com/")) return realFetch(input, options);
  const email = await new Request(input, options).text();
  appendFileSync(process.env.CAUGHT_EMAILS, `${email}\n`);
  return Response.json({ id: "caught" });
};
