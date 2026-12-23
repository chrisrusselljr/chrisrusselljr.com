/** Pictures and videos: uploading them, who can see them, and deleting the ones nothing needs. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { crc32 } from "node:zlib";
import { MarkdownManager } from "@tiptap/markdown";
import sharp from "sharp";
import { PROJECTS } from "../src/projects.ts";
import { FORMATS } from "../src/studio/edit/formats.ts";
import closeStats from "../netlify/functions/close-stats.mts";
import mcp from "../netlify/functions/mcp.mts";
import media from "../netlify/functions/media.mts";
import pictures from "../netlify/functions/pictures.mts";
import connections from "../netlify/functions/studio-connections.mts";
import posts from "../netlify/functions/studio-posts.mts";
import upload from "../netlify/functions/upload.mts";
import { isAnimated } from "../netlify/lib/posts/images.ts";
import { renderMarkdown } from "../netlify/lib/posts/markdown.ts";
import { openBlobs } from "../netlify/lib/posts/posts.ts";
import { saveImage } from "../netlify/lib/posts/save-image.ts";
import {
  act,
  approve,
  call,
  claude,
  contextFor,
  draft,
  ORIGIN,
  READY,
  signIn,
} from "./helpers/studio.ts";

test("an image is private until a published post uses it", async () => {
  const cookie = await signIn();
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const upload = (body: BodyInit) =>
    call(media, "POST", "/api/studio/images?width=8&height=6", { cookie, body });
  assert.equal((await upload("<svg onload=alert(1)>")).status, 415);

  const { url } = (await upload(png)).data;
  const params = { name: url.slice("/media/".length) };
  assert.equal((await call(media, "GET", url, { params })).status, 404);
  assert.equal((await call(media, "GET", url, { params, cookie })).status, 200);

  const saved = await draft(cookie, { ...READY, body: `![A \\] bracket](${url} "Caption")` });
  const { data: published } = await act(cookie, saved, "publish");
  assert.equal((await call(media, "GET", url, { params })).status, 200);
  await act(cookie, published, "unpublish");
  assert.equal((await call(media, "GET", url, { params })).status, 404);
});

test("a preview link opens one draft's images, until Claude is disconnected", async () => {
  const cookie = await signIn();
  const use = await claude(false);
  const link = (await use("get_upload_link")).data.url;
  const photo = await sharp({
    create: { width: 3000, height: 1500, channels: 3, background: "red" },
  })
    .withExif({ IFD3: { GPSLatitude: "51/1 30/1 0/1" } })
    .jpeg()
    .toBuffer();
  assert.ok((await sharp(photo).metadata()).exif, "the photo says where it was taken");

  const send = (body: BodyInit, url = link) =>
    call(upload, "POST", url.slice(ORIGIN.length), { body, origin: "" });
  const { status, data } = await send(new Uint8Array(photo));
  assert.equal(status, 201);
  assert.match(data.url, /-2000x1000\.webp$/);
  assert.equal((await send("<svg onload=alert(1)>")).status, 409);
  assert.equal((await send("\x89PNG but not really")).status, 409);
  const [body] = link.split("pass=")[1].split(".");
  for (const madeUp of ["x", "a.b", `${body}.${body}`]) {
    const url = `${ORIGIN}/mcp/images?pass=${madeUp}`;
    assert.equal((await send(new Uint8Array(photo), url)).status, 401);
    assert.equal((await call(pictures, "GET", `/mcp/pictures?pass=${madeUp}`)).status, 401);
    const madeUpImage = call(media, "GET", `${data.url}?pass=${madeUp}`, {
      params: { name: data.url.slice("/media/".length) },
    });
    assert.equal((await madeUpImage).status, 404);
  }

  const name = data.url.slice("/media/".length);
  const stored = await openBlobs(contextFor()).get(`images/${name}`, { type: "arrayBuffer" });
  assert.equal((await sharp(Buffer.from(stored!)).metadata()).exif, undefined);

  const { id } = (await use("create_draft", { ...READY, body: data.markdown })).data;
  const other = (await use("create_draft", READY)).data;
  const passFor = async (id: string) =>
    new URL((await use("get_preview_link", { id })).data.url).searchParams.get("pass");
  const see = async (pass: string | null) =>
    (await call(media, "GET", `${data.url}?pass=${pass}`, { params: { name } })).status;
  const pass = await passFor(id);
  assert.equal(await see(pass), 200);
  assert.equal(await see(await passFor(other.id)), 404);
  assert.equal(await see(new URL(link).searchParams.get("pass")), 404);
  // Neither kind of link is a way in to the studio or the tools.
  assert.equal((await call(mcp, "POST", "/mcp", { token: pass!, body: {} })).status, 401);
  assert.equal((await call(posts, "GET", "/", { cookie: `__Host-studio=${pass}` })).status, 401);

  const { data: all } = await call(connections, "GET", "/", { cookie });
  for (const { id } of all.connections) {
    await call(connections, "DELETE", "/", { cookie, params: { id } });
  }
  assert.equal(await see(pass), 404);
  assert.equal((await send(new Uint8Array(photo))).status, 401);
});

test("Claude can add an image with words of its own, and change one place in a post", async () => {
  const use = await claude(false);
  const dot = { create: { width: 8, height: 6, channels: 3, background: "red" } } as const;
  const data = (await sharp(dot).png().toBuffer()).toString("base64");
  const words = { alt: "A [red]\n dot", caption: 'The "dot" \\' };
  const { data: image } = await use("add_image", { data, ...words });
  const html = await renderMarkdown(image.markdown);
  assert.match(html, /alt="A red dot"/);
  assert.match(html, /<figcaption>The [“"]dot[”"] \\<\/figcaption>/);
  assert.match(html, /width="8" height="6"/);

  const url = "https://photos.test/a.png";
  assert.equal((await use("add_image", { alt: "x" })).failed, true);
  assert.equal((await use("add_image", { alt: "x", data, url })).failed, true);
  const svg = Buffer.from("<svg/>").toString("base64");
  assert.match((await use("add_image", { alt: "x", data: svg })).text, /PNG first/);
  assert.match((await use("add_image", { alt: "x", url: "http://a.test/" })).text, /https/);

  const body = "First.\n\nSame.\n\nSame.";
  const { data: made } = await use("create_draft", { title: "Edits", body });
  const { id, version } = made;
  const edit = (find: string, replace: string, at = version) =>
    use("edit_draft", { id, version: at, find, replace });
  assert.match((await edit("Same.", "x")).text, /more than once/);
  assert.match((await edit("Missing", "x")).text, /isn't in the post/);
  // "$&" would mean something to String.replace.
  const { data: edited } = await edit("First.", `First $&.\n\n${image.markdown}`);
  assert.equal("body" in edited, false, "the whole post isn't sent back");
  assert.equal(edited.changed, `First $&.\n\n${image.markdown}\n\nSame.\n\nSame.`);
  assert.equal((await use("get_post", { id })).data.body, edited.changed);
  assert.equal((await edit("First", "x")).failed, true, "the version is old");

  const elsewhere = { id, version: edited.version, body: "![a](https://photos.test/a.png)" };
  const { suggestions } = (await use("update_draft", elsewhere)).data;
  assert.ok(suggestions.some((tip: string) => tip.includes("another site")));
});

test("only an image that nothing could still need can be deleted", async (t) => {
  const use = await claude(true);
  const dot = { create: { width: 8, height: 6, channels: 3, background: "red" } } as const;
  const data = (await sharp(dot).png().toBuffer()).toString("base64");
  const add = async () => (await use("add_image", { data, alt: "Dot" })).data;
  const [spare, drafted, earlier, live, binned] = await Promise.all(Array.from({ length: 5 }, add));

  await use("create_draft", { title: "Drafted", body: drafted.markdown });
  const { data: first } = await use("create_draft", { title: "Earlier", body: earlier.markdown });
  const cookie = await signIn();
  await call(posts, "PUT", "/", {
    cookie,
    params: { id: first.id },
    body: { version: first.version, changes: { body: "Without it." } },
  });
  assert.equal((await use("get_post", { id: first.id })).data.body, "Without it.");
  const { data: shown } = await use("create_draft", { ...READY, body: live.markdown });
  const { data: out } = await use("publish_post", {
    id: shown.id,
    version: await approve(shown.id),
  });
  await use("update_draft", { id: shown.id, version: out.version, body: "Without it." });
  const { data: gone } = await use("create_draft", { title: "Binned", body: binned.markdown });
  await use("delete_draft", { id: gone.id });

  assert.deepEqual((await use("list_unused_images", {})).data.images, [spare.url]);
  assert.match((await use("delete_image", { image: spare.url })).text, /last 10 minutes/);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60 * 1000 });
  for (const { url } of [drafted, earlier, live, binned]) {
    assert.match((await use("delete_image", { image: url })).text, /still uses/);
  }
  assert.equal((await use("delete_image", { image: spare.url })).failed, false);
  assert.equal((await use("view_image", { image: spare.url })).failed, true);
  assert.equal((await use("delete_image", { image: "/media/../drafts/x" })).failed, true);
});

/** Three frames of plain color, as an animated file. */
async function moving(format: "webp" | "gif", side = 60) {
  const frames = await Promise.all(
    ["red", "lime", "blue"].map((background) =>
      sharp({ create: { width: side, height: side / 2, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  );
  const image = sharp(frames, { join: { animated: true } });
  return image[format]({ delay: [100, 200, 300] }).toBuffer();
}

/** A PNG with an extra chunk after its header. Nothing here reads the checksum. */
function addChunk(png: Buffer, type: string, content: Buffer) {
  const chunk = Buffer.alloc(content.length + 12);
  chunk.writeUInt32BE(content.length, 0);
  chunk.write(type, 4, "latin1");
  content.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + content.length)), 8 + content.length);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

const stored = async (address: string) => {
  const name = address.slice("/media/".length);
  const bytes = await openBlobs(contextFor()).get(`images/${name}`, { type: "arrayBuffer" });
  return Buffer.from(bytes!);
};

test("an animated picture keeps moving, and the answer says so", async () => {
  const use = await claude(false);
  const add = async (bytes: Buffer) =>
    (await use("add_image", { data: bytes.toString("base64"), alt: "Colors" })).data;

  const { url, animated } = await add(await moving("webp", 2400));
  assert.equal(animated, true);
  assert.match(url, /-2000x1000\.webp$/);
  const { pages, delay } = await sharp(await stored(url)).metadata();
  assert.deepEqual([pages, delay], [3, [100, 200, 300]]);
  assert.equal((await add(await moving("gif"))).animated, true);

  const still = await sharp({ create: { width: 8, height: 6, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  assert.equal((await add(still)).animated, false);
  assert.equal((await add(await sharp(still).gif().toBuffer())).animated, false);
  assert.equal((await add(await sharp(still).webp().toBuffer())).animated, false);

  // This one says it's animated, but its other frames are gone.
  const webp = await moving("webp");
  const second = webp.indexOf("ANMF", webp.indexOf("ANMF") + 4);
  const single = Buffer.from(webp.subarray(0, second));
  single.writeUInt32LE(single.length - 8, 4);
  const { url: stillUrl, animated: moves } = await add(single);
  assert.equal(moves, false);
  assert.match(stillUrl, /-60x30\.webp$/);

  // Two frames, says the chunk that makes a PNG an animated one.
  const frames = Buffer.from("0000000200000000", "hex");
  const secret = addChunk(still, "tEXt", Buffer.from("Comment\0Filmed at home"));
  const png = await add(addChunk(secret, "acTL", frames));
  assert.equal(png.animated, true);
  assert.match(png.url, /-8x6\.png$/);
  const kept = await stored(png.url);
  assert.equal(isAnimated(kept), true);
  assert.equal(kept.includes("Filmed at home"), false);
  assert.equal((await sharp(kept).metadata()).width, 8);

  const huge = addChunk(addChunk(still, "acTL", frames), "tEXt", Buffer.alloc(4_000_000));
  await assert.rejects(saveImage(huge, contextFor()), /over 4 MB/);

  const link = (await use("get_upload_link")).data.url.slice(ORIGIN.length);
  const send = async (bytes: Buffer) =>
    (await call(upload, "POST", link, { body: new Uint8Array(bytes) })).data.animated;
  assert.deepEqual([await send(await moving("webp")), await send(still)], [true, false]);

  // The studio sends these as they are.
  const cookie = await signIn();
  const body = new Uint8Array(await moving("webp"));
  const path = "/api/studio/images?width=60&height=30";
  const { data } = await call(media, "POST", path, { cookie, body });
  assert.equal(isAnimated(await stored(data.url)), true);
});

test("see_draft says which pictures move", async () => {
  const use = await claude(false);
  const add = async (bytes: Buffer) =>
    (await use("add_image", { data: bytes.toString("base64"), alt: "Colors" })).data;
  const dot = { create: { width: 8, height: 6, channels: 3, background: "red" } } as const;
  const [moves, still] = [
    await add(await moving("webp")),
    await add(await sharp(dot).png().toBuffer()),
  ];
  const see = async (body: string) => {
    const { id } = (await use("create_draft", { title: "Look", body })).data;
    const taken = { parts: 1, pictures: ["AAAA"] };
    const { fetch } = globalThis;
    const fake = mock.method(globalThis, "fetch", async (url: string, options: RequestInit) =>
      String(url).startsWith(ORIGIN) ? Response.json(taken) : fetch(url, options),
    );
    const { data, text } = await use("see_draft", { id });
    assert.ok(data, text);
    fake.mock.restore();
    return data;
  };
  const about = await see(`${moves.markdown}\n\n${still.markdown}`);
  assert.deepEqual(about.animated, [moves.url]);
  assert.match(about.note, /one frame/);
  assert.equal("animated" in (await see(still.markdown)), false);
  const clip = `/media/${"0".repeat(8)}-0000-0000-0000-${"0".repeat(12)}-16x9.mp4`;
  assert.deepEqual((await see(`![A clip](${clip})`)).videos, [clip]);
});

const CLIP = readFileSync("tests/helpers/clip.mp4");

/** The clip with something after it, so that it takes more than one part. */
const longClip = (length: number) => {
  const rest = Buffer.alloc(length - CLIP.length);
  rest.writeUInt32BE(rest.length, 0);
  rest.write("free", 4, "latin1");
  rest.write("Left behind", 8, "latin1");
  return Buffer.concat([CLIP, rest]);
};

test("a short video is uploaded in parts, checked, and plays from any point", async () => {
  const use = await claude();
  const still = { create: { width: 160, height: 90, channels: 3, background: "red" } } as const;
  const data = (await sharp(still).jpeg().toBuffer()).toString("base64");
  const poster = (await use("add_image", { data, alt: "Red" })).data.url;
  const words = { poster, alt: "Colors changing", caption: "A test" };

  /** Sends a video the way the command from the tool does. */
  async function send(video: Buffer) {
    const { upload: id, url, command } = (await use("get_video_upload_link")).data;
    assert.ok(command.includes(url));
    const answers = [];
    for (let part = 0; part <= 5; part++) {
      const body = new Uint8Array(video.subarray(part * 4_000_000, (part + 1) * 4_000_000));
      answers.push(
        await call(upload, "POST", `${url.slice(ORIGIN.length)}&part=${part}`, { body }),
      );
    }
    return { id, last: answers.at(-1)! };
  }

  const video = longClip(9_000_000);
  const { id: sent } = await send(video);
  assert.equal(
    (await use("add_video", { ...words, upload: sent, poster: "/media/x" })).failed,
    true,
  );
  const { data: added, text } = await use("add_video", { ...words, upload: sent });
  assert.match(added.url, /-160x90\.mp4$/, text);
  assert.equal(added.poster, added.url.replace(".mp4", ".webp"));
  assert.equal((await use("add_video", { ...words, upload: sent })).failed, true, "used up");

  const html = await renderMarkdown(added.markdown);
  assert.match(html, /^<figure><video [^>]*><\/video><figcaption>A test<\/figcaption><\/figure>$/);
  for (const part of [
    "controls",
    "muted",
    "playsinline",
    `poster="${added.poster}"`,
    'width="160"',
  ]) {
    assert.ok(html.includes(part), part);
  }
  assert.match(html, /aria-label="Colors changing"/);
  assert.doesNotMatch(html, /autoplay/);
  const studio = new MarkdownManager({ extensions: FORMATS });
  assert.equal(await renderMarkdown(studio.serialize(studio.parse(added.markdown))), html);

  const params = { name: added.url.slice("/media/".length) };
  const get = async (range?: string) => {
    const headers: Record<string, string> = range ? { range } : {};
    const request = new Request(ORIGIN + added.url, { headers });
    const response = await media(request, contextFor(params));
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, says: response.headers.get("content-range"), bytes };
  };
  assert.equal((await get()).status, 404, "it's private until it's published");
  const { data: made } = await use("create_draft", { ...READY, body: added.markdown });
  await use("publish_post", { id: made.id, version: await approve(made.id) });

  const whole = await get();
  assert.deepEqual([whole.status, whole.bytes.length], [200, video.length]);
  assert.equal(whole.bytes.includes("SECRETPLACE"), false);
  assert.equal(whole.bytes.includes("Left behind"), false);
  const ranges = [
    ["bytes=0-1", 0, 1],
    ["bytes=0-", 0, 3_999_999],
    ["bytes=3999990-8000009", 3_999_990, 8_000_009],
    ["bytes=8500000-", 8_500_000, 8_999_999],
    ["bytes=-10", 8_999_990, 8_999_999],
  ] as const;
  for (const [range, start, end] of ranges) {
    const { status, says, bytes } = await get(range);
    assert.deepEqual([status, says], [206, `bytes ${start}-${end}/9000000`]);
    assert.ok(bytes.equals(whole.bytes.subarray(start, end + 1)), range);
  }
  assert.equal((await get("bytes=9000000-")).status, 416);
  assert.equal(
    (await call(media, "GET", added.poster, { params: { name: added.poster.slice(7) } })).status,
    200,
  );

  assert.match((await send(longClip(20_000_001))).last.data.error, /over 20 MB/);
  const refuse = async (bytes: Buffer, why: RegExp) => {
    const { id } = await send(bytes);
    assert.match((await use("add_video", { ...words, upload: id })).text, why);
  };
  const swap = (from: string, to: string) =>
    Buffer.from(CLIP.toString("latin1").replaceAll(from, to), "latin1");
  await refuse(Buffer.from("<svg/>"), /isn't an MP4/);
  await refuse(CLIP.subarray(0, 2000), /damaged/);
  await refuse(swap("avc1", "hvc1"), /H\.264/);
  await refuse(swap("ftypisom", "ftypqt  "), /QuickTime/);
  for (const kind of ["text", "meta"]) await refuse(swap("vide", kind), /where it was filmed/);
});

test("an unused video is listed once, and deleted with its poster and parts", async (t) => {
  const cookie = await signIn();
  const id = crypto.randomUUID();
  const path = `/api/studio/videos?upload=${id}`;
  const jpeg = await sharp({ create: { width: 16, height: 9, channels: 3, background: "red" } })
    .jpeg()
    .toBuffer();
  const poster = new Uint8Array(jpeg);
  assert.equal((await call(media, "POST", path, { body: poster })).status, 401);
  assert.equal((await call(media, "POST", path, { cookie, body: poster })).status, 409);
  await call(media, "POST", `${path}&part=0`, { cookie, body: new Uint8Array(CLIP) });
  const { url } = (await call(media, "POST", path, { cookie, body: poster })).data;

  const use = await claude();
  assert.deepEqual((await use("list_unused_images")).data.images, [url]);
  const { data: made } = await use("create_draft", { ...READY, body: `![Colors](${url})` });
  assert.deepEqual((await use("list_unused_images")).data.images, []);
  assert.deepEqual((await use("check_links", { id: made.id })).data.broken, []);
  const { data: still } = await use("update_draft", {
    id: made.id,
    version: made.version,
    body: `![Still](${url.replace(".mp4", ".webp")})`,
  });
  assert.equal(still.id, made.id);
  assert.deepEqual((await use("list_unused_images")).data.images, [], "its poster is in use");

  const other = { cookie, body: new Uint8Array(CLIP) };
  await call(media, "POST", `/api/studio/videos?upload=${crypto.randomUUID()}&part=0`, other);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 32 * 24 * 60 * 60 * 1000 });
  await call(posts, "DELETE", "/", { cookie: await signIn(), params: { id: made.id } });
  t.mock.timers.setTime(Date.now() + 31 * 24 * 60 * 60 * 1000);
  await closeStats(new Request(ORIGIN), contextFor());
  assert.equal((await (await claude())("delete_image", { image: url })).failed, false);
  const { blobs } = await openBlobs(contextFor()).list();
  const left = blobs.filter(({ key }) => /^(images|videos|uploads)\//.test(key));
  assert.deepEqual(left, []);
});

const onProject = PROJECTS.find(({ video }) => video)?.video;

test("a project's video stays public when no post uses it", { skip: !onProject }, async () => {
  const cookie = await signIn();
  const src = onProject!.src;
  const blobs = openBlobs(contextFor());
  for (const address of [src, src.replace(".mp4", ".webp")]) {
    await blobs.set(address.replace("/media/", "images/"), "a file");
  }
  const saved = await draft(cookie, { ...READY, body: `![A tour](${src})` });
  const { data: published } = await act(cookie, saved, "publish");
  assert.equal((await act(cookie, published, "unpublish")).status, 200);
  assert.ok(await blobs.get(src.replace("/media/", "published-images/")));
  assert.deepEqual((await (await claude())("list_unused_images")).data.images, []);
});
