/**
 * Browser tests, run headless against a full local copy of the site. The local server
 * keeps notes in a throwaway store, catches emails and stands in for Google, so nothing here is real.
 */
import { defineConfig, devices } from "@playwright/test";
import { CAUGHT_EMAILS, PASSKEY, PASSWORD } from "./tests/browser/fixtures.ts";

const PORT = 4399;
const BASE = `http://localhost:${PORT}`;
/** Someone who's been asked before, so that the notice about being remembered doesn't come up. */
const ANSWERED = {
  cookies: [],
  origins: [
    {
      origin: BASE,
      localStorage: [{ name: "remember-me", value: `no ${Date.now() + 86_400_000}` }],
    },
  ],
};
const JOURNEYS = "journeys/*.spec.ts";
// Firefox can't pretend to be a phone here, but it can be the size of one.
const SMALL_FIREFOX = { ...devices["Desktop Firefox"], viewport: { width: 412, height: 839 } };

export default defineConfig({
  testDir: "tests/browser",
  forbidOnly: Boolean(process.env.CI),
  // One at a time, because the tests share one guestbook.
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: BASE, screenshot: "only-on-failure", storageState: ANSWERED },
  projects: [
    { name: "desktop", use: devices["Desktop Chrome"] },
    { name: "phone", use: devices["Pixel 7"] },
    // The other browsers only take the journeys, which are what a visitor would notice.
    { name: "firefox", testMatch: JOURNEYS, use: devices["Desktop Firefox"] },
    { name: "small-firefox", testMatch: JOURNEYS, use: SMALL_FIREFOX },
    { name: "safari", testMatch: JOURNEYS, use: devices["Desktop Safari"] },
    { name: "iphone", testMatch: JOURNEYS, use: devices["iPhone 15"] },
  ],
  webServer: {
    // Starts from an empty guestbook. --ignore-lock lets it run beside `npm run dev`.
    command: `rm -rf .netlify/blobs-serve ${CAUGHT_EMAILS} ${PASSKEY} && astro dev --ignore-lock --port ${PORT}`,
    url: `${BASE}/api/guestbook`,
    env: {
      GUESTBOOK_KEY: PASSWORD,
      RESEND_API_KEY: "not-a-real-key",
      GOOGLE_SIGN_IN_ID: "not-a-real-id",
      GOOGLE_SIGN_IN_SECRET: "not-a-real-secret",
      FOOTFALL_URL: "https://footfall.test",
      FOOTFALL_SEND_KEY: "not-a-real-key-to-send",
      FOOTFALL_OWNER_KEY: "not-a-real-key-to-read",
      CAUGHT_EMAILS,
      NODE_OPTIONS:
        "--import ./tests/browser/catch-email.mjs --import ./tests/browser/build-once.mjs --import ./tests/browser/keep-cookies.mjs",
    },
  },
});
