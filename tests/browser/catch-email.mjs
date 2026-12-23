/** Loaded into the local server by Playwright, so that no test can send a real email or reach Google. */
import { appendFileSync } from "node:fs";
import { ada, answerAsGoogle, answerAsSearchConsole, idToken } from "../helpers/google.ts";

/** What the tests come back from Google with, after letting the site read Search Console. */
const SEARCH_CODE = "search-console";

const realFetch = globalThis.fetch;

globalThis.fetch = async (input, options) => {
  const url = input instanceof Request ? input.url : String(input);
  // Checking the growth numbers also asks GitHub, which has nothing to say here.
  if (url.startsWith("https://api.github.com/")) return new Response("{}", { status: 404 });
  if (/^https:\/\/(oauth2|www)\.googleapis\.com\//.test(url)) {
    const site = process.env.URL ?? "http://localhost";
    // A copy, because what a request holds can only be read once.
    const request = new Request(input instanceof Request ? input.clone() : input, options);
    const search = await answerAsSearchConsole(request, SEARCH_CODE, site);
    if (search) return search;
  }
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
