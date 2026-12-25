/** Opening web addresses for Claude, without ever reaching this server's own network. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import { afterEach, mock, test } from "node:test";
import { compare } from "../netlify/lib/posts/compare.ts";
import { checkLinks, linksIn } from "../netlify/lib/posts/links.ts";
import { fetchImage, isPublicAddress } from "../netlify/lib/http/public-web.ts";

afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
});

type Answer = { status?: number; location?: string; chunks?: Buffer[] };
type Lookup = (
  name: string,
  options: object,
  done: (error: Error | null, address?: string) => void,
) => void;

/** Answers requests in order, after looking the name up the way a real connection does. */
function answerWith(answers: Answer[], addressOf: (name: string) => string) {
  const asked: string[] = [];
  mock.method(dns, "lookup", (name: string, _options: object, done: Function) =>
    done(null, [{ address: addressOf(name), family: 4 }]),
  );
  mock.method(https, "get", (url: URL, options: { lookup: Lookup }, respond: Function) => {
    const request = Readable.from([]);
    options.lookup(url.hostname, {}, (error) => {
      if (error) return setImmediate(() => request.emit("error", error));
      asked.push(url.href);
      const { status = 200, location, chunks = [] } = answers.shift()!;
      const headers = { location };
      respond(Object.assign(Readable.from(chunks), { statusCode: status, headers }));
    });
    return request;
  });
  syncBuiltinESMExports();
  return asked;
}

/** Answers each site with its own status, by the first part of its name. */
function answerByName(statuses: Record<string, number>) {
  const asked: string[] = [];
  mock.method(dns, "lookup", (name: string, _options: object, done: Function) =>
    done(null, [{ address: name === "inside.test" ? "10.0.0.1" : "8.8.8.8", family: 4 }]),
  );
  const get = (url: URL, options: { lookup: Lookup }, respond: Function) => {
    const request = Readable.from([]);
    options.lookup(url.hostname, {}, (error) => {
      if (error) return setImmediate(() => request.emit("error", error));
      asked.push(url.hostname);
      const statusCode = statuses[url.hostname.split(".")[0]];
      respond(Object.assign(Readable.from([]), { statusCode, headers: {} }));
    });
    return request;
  };
  mock.method(https, "get", get);
  mock.method(http, "get", get);
  syncBuiltinESMExports();
  return asked;
}

test("only public addresses count as public", () => {
  for (const address of ["93.184.215.14", "8.8.8.8", "2606:4700::1111"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
  const mine = ["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0"];
  const more = [
    "100.64.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "fd00:ec2::254",
    "fe80::1",
    "64:ff9b::a00:1",
  ];
  for (const address of [
    ...mine,
    ...more,
    "2002:7f00:1::",
    "2001:db8::1",
    "2::1",
    "not an address",
  ]) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test("an image is copied, through a redirect", async () => {
  const chunks = [Buffer.from("ab"), Buffer.from("cd")];
  const answers = [{ status: 302, location: "https://cdn.test/a.png" }, { chunks }];
  const asked = answerWith(answers, () => "93.184.215.14");
  assert.equal(String(await fetchImage("https://photos.test/a")), "abcd");
  assert.deepEqual(asked, ["https://photos.test/a", "https://cdn.test/a.png"]);
});

test("an address that isn't an ordinary public one is refused before anything is sent", async () => {
  const asked = answerWith([], (name) => (name === "inside.test" ? "169.254.169.254" : "8.8.8.8"));
  for (const address of [
    "http://photos.test/a.png",
    "file:///etc/passwd",
    "https://127.0.0.1/a.png",
    "https://2130706433/a.png", // 127.0.0.1 written as one number
    "https://[::1]/a.png",
    "https://photos.test:9001/a.png",
    "https://me:secret@photos.test/a.png",
    "https://inside.test/a.png", // a public name for a private address
  ]) {
    await assert.rejects(fetchImage(address), address);
  }
  assert.deepEqual(asked, []);
});

test("a redirect can't lead inside, and can't go on for ever", async () => {
  const inside = (name: string) => (name === "inside.test" ? "10.0.0.1" : "8.8.8.8");
  const asked = answerWith([{ status: 302, location: "https://inside.test/" }], inside);
  await assert.rejects(fetchImage("https://photos.test/"), /public web/);
  assert.equal(asked.length, 1);
  mock.restoreAll();
  answerWith([{ status: 302, location: "https://[nowhere" }], inside);
  await assert.rejects(fetchImage("https://photos.test/"), /starts with https/);
  mock.restoreAll();
  const loop = Array(9).fill({ status: 302, location: "https://photos.test/" });
  assert.equal(answerWith(loop, inside).length, 0);
  await assert.rejects(fetchImage("https://photos.test/"), /too many times/);
});

test("a huge file is dropped partway, and an error page isn't an image", async () => {
  const chunks = Array(12).fill(Buffer.alloc(1_000_000));
  answerWith([{ chunks }, { status: 404 }], () => "8.8.8.8");
  await assert.rejects(fetchImage("https://photos.test/"), /over 10 MB/);
  await assert.rejects(fetchImage("https://photos.test/"), /404/);
});

test("links are found however they're written, once each", async () => {
  const body =
    "[a](/a) [b][b] <https://b.test/x> ![c](/media/c.webp) [a](/a) [mail](mailto:me@a.test)\n\n" +
    "`[no](/code)` https://bare.test/\n\n[b]: https://b.test/ref";
  assert.deepEqual((await linksIn(body)).sort(), [
    "/a",
    "/media/c.webp",
    "https://b.test/ref",
    "https://b.test/x",
    "https://bare.test/",
  ]);
});

test("a link check says which links are broken, and which sites wouldn't say", async () => {
  const statuses: Record<string, number> = { gone: 404, shy: 403, fine: 200 };
  mock.method(globalThis, "fetch", async (url: URL) =>
    url.pathname === "/old"
      ? new Response(null, { status: 301, headers: { location: "/old/" } })
      : new Response(null, { status: url.pathname === "/blog/" ? 200 : 404 }),
  );
  const asked = answerByName(statuses);
  const blobs = { getMetadata: async () => null } as never;
  const body = [
    "## Some heading",
    "[1](#some-heading) [2](#nowhere) [3](/blog/) [4](/old) [5](/media/x.webp)",
    "[6](https://fine.test/) [7](https://gone.test/) [8](http://shy.test/)",
    "[9](https://inside.test/) [10](http://169.254.169.254/) [11](//fine.test/other) [12](https://fine.test:8443/)",
  ].join("\n\n");
  const report = await checkLinks(body, "https://site.test", blobs);
  const names = (links: { link: string }[]) => links.map(({ link }) => link).sort();
  assert.equal(report.checked, 12);
  assert.deepEqual(names(report.broken), [
    "#nowhere",
    "/media/x.webp",
    "/old",
    "http://169.254.169.254/",
    "https://gone.test/",
    "https://inside.test/",
  ]);
  assert.deepEqual(names(report.unsure), ["http://shy.test/", "https://fine.test:8443/"]);
  assert.ok(
    asked.every((host) => host !== "inside.test"),
    "nothing private was opened",
  );
});

test("a link isn't called broken because storage didn't answer", async () => {
  mock.method(console, "error", () => {});
  const blobs = { getMetadata: async () => Promise.reject(new Error("down")) } as never;
  const name = `/media/${randomUUID()}-10x10.webp`;
  const report = await checkLinks(`[1](${name}) [2](#%E0%A4%A)`, "https://site.test", blobs);
  assert.deepEqual([report.unsure[0].link, report.broken[0].link], [name, "#%E0%A4%A"]);
});

test("a link check stops at 50, and says what's left", async () => {
  mock.method(globalThis, "fetch", async () => new Response());
  const body = Array.from({ length: 53 }, (_, index) => `[x](/${index})`).join(" ");
  const report = await checkLinks(body, "https://site.test", {} as never);
  assert.deepEqual([report.checked, report.notChecked.length], [50, 3]);
});

test("two long posts with nothing in common don't take for ever to compare", () => {
  const post = (word: string) => ({
    title: "",
    slug: "",
    description: "",
    body: Array.from({ length: 20_000 }, (_, line) => `${word}${line}`).join("\n"),
  });
  const started = Date.now();
  assert.match(String(compare(post("a"), post("b")).body), /Too different/);
  assert.ok(Date.now() - started < 10_000);
});
