/** The one function in front of the studio's API. What each part does has tests of its own. */
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import studio, { config } from "../netlify/functions/studio.mts";
import { contextFor, ORIGIN } from "./helpers/studio.ts";

const paths = config.path as string[];
const ask = (path: string) => studio(new Request(ORIGIN + path), contextFor());

test("every address of the studio's API reaches its part, and none answers a stranger", async () => {
  for (const path of paths.filter((path) => path !== "/api/studio/challenge")) {
    assert.equal((await ask(path.replaceAll(/:\w+/g, "x"))).status, 401, path);
  }
  assert.equal((await ask("/api/studio/challenge")).status, 200);
});

test("every part has an address", async () => {
  for (const file of await readdir("netlify/lib/studio-api")) {
    assert.ok(paths.includes(`/api/studio/${file.replace(".ts", "")}`), file);
  }
});
