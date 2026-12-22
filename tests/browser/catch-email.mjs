/** Loaded into the local server by Playwright, so that no test can send a real email or reach Google. */
import { appendFileSync } from "node:fs";
import { ada, answerAsGoogle, idToken } from "../google.ts";

const realFetch = globalThis.fetch;

globalThis.fetch = async (input, options) => {
  const url = input instanceof Request ? input.url : String(input);
  const google = await answerAsGoogle(url, async () => {
    // The tests use the nonce as the code, since there's no Google here to remember it.
    const nonce = new URLSearchParams(await new Request(input, options).text()).get("code");
    return idToken({ ...ada, aud: process.env.GOOGLE_SIGN_IN_ID, nonce });
  });
  if (google) return google;
  if (!url.startsWith("https://api.resend.com/")) return realFetch(input, options);
  const email = await new Request(input, options).text();
  appendFileSync(process.env.CAUGHT_EMAILS, `${email}\n`);
  return Response.json({ id: "caught" });
};
