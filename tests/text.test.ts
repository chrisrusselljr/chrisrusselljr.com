import assert from "node:assert/strict";
import { test } from "node:test";
import { curlQuotes, readingTime } from "../src/lib/text.ts";

test("quotes curl the right way", () => {
  assert.equal(curlQuotes(`Don't say "it's 'fine'"`), "Don’t say “it’s ‘fine’”");
  assert.equal(curlQuotes("Lessons from the '90s"), "Lessons from the ’90s");
});

test("reading time is never zero", () => {
  assert.equal(readingTime("Short."), "1 min read");
  assert.equal(readingTime("word ".repeat(700)), "3 min read");
});
