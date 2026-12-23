/**
 * Netlify enforces rate limits itself, so they can't be tried out here. This makes sure that
 * they're still there, and that nothing a stranger can send has slipped out from under them.
 */
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import { config as everything } from "../netlify/edge-functions/limit.ts";
import { config as agents } from "../netlify/functions/agents-send.mts";
import { config as submissions } from "../netlify/functions/submit.mts";

test("every address on the site has a limit for each visitor", () => {
  assert.equal(everything.path, "/*");
  assert.equal(everything.excludedPath, undefined);
  assert.ok(everything.rateLimit!.windowLimit! <= 300);
});

test("forms and sign-in share a stricter limit", () => {
  for (const path of [
    "/api/guestbook/sign",
    "/api/message",
    "/api/reply",
    "/api/studio/session",
  ] as const) {
    assert.ok(submissions.path!.includes(path), path);
  }
  assert.ok(submissions.rateLimit!.windowLimit! <= 10);
});

test("what agents send isn't in it, because it would count what's turned away", () => {
  const paths = agents.path as string[];
  assert.ok(paths.includes("/api/agents/message"));
  assert.ok(!paths.some((path) => (submissions.path as string[]).includes(path)));
  assert.equal(agents.rateLimit, undefined);
});

test("there are only two limits, because Netlify's free plan allows no more", async () => {
  const limited: string[] = [];
  for (const folder of ["functions", "edge-functions"]) {
    for (const file of await readdir(`netlify/${folder}`)) {
      const { config } = await import(`../netlify/${folder}/${file}`);
      if (config?.rateLimit) limited.push(file);
    }
  }
  assert.deepEqual(limited.sort(), ["limit.ts", "submit.mts"]);
});
