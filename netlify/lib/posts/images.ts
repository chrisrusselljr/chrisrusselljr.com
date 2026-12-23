/**
 * Names and types of the pictures and videos in posts. A name looks like <uuid>-1600x900.webp, so
 * pages can reserve the right space before the file loads. A video's poster, the picture shown until
 * it plays, has the video's own name with .webp at the end.
 */
// Netlify limits a function's request to 6 MB, and encoding uses up part of that.
export const MAX_BYTES = 4_000_000;

const BASE = "[0-9a-f-]{36}-\\d{1,5}x\\d{1,5}";
const IMAGE = new RegExp(`^${BASE}\\.(?:webp|jpg|png|gif)$`);
const VIDEO = new RegExp(`^${BASE}\\.mp4$`);
const LINK = new RegExp(`/media/(${BASE}\\.(?:webp|jpg|png|gif|mp4))`, "g");

const TYPES: Record<string, string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
};

export const isImageName = (name: string) => IMAGE.test(name);
export const isVideoName = (name: string) => VIDEO.test(name);
/** Whether an address in a post is one of this site's videos. */
export function isVideoAddress(address: string) {
  const [, folder, name, ...rest] = address.split("/");
  return folder === "media" && !rest.length && isVideoName(name);
}
export const imageType = (name: string) => TYPES[name.split(".").pop()!];

/** The poster of a video on this site, by name or by address. */
export const posterOf = (video: string) => video.replace(/\.mp4$/, ".webp");

/** Every file on this site that a post uses, posters included. */
export const imagesIn = (markdown: string) =>
  [...markdown.matchAll(LINK)].flatMap(([, name]) =>
    isVideoName(name) ? [name, posterOf(name)] : [name],
  );
export const imageAltsIn = (markdown: string) =>
  [...markdown.matchAll(/!\[([^\]]*)\]\(/g)].map((m) => m[1].trim());

export const newImageName = (width: number, height: number, extension: string) =>
  `${crypto.randomUUID()}-${width}x${height}.${extension}`;

export function imageSize(path: string) {
  const size = path.match(/-(\d+)x(\d+)\.\w+$/);
  return size && { width: Number(size[1]), height: Number(size[2]) };
}

// The studio reads files with these too, so they can't use anything that only Node has.

const textAt = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

/** The file's real type, judged by its first bytes and not by what the upload claims. */
export function detectExtension(bytes: Uint8Array) {
  const start = textAt(bytes, 0, 12);
  if (start.startsWith("RIFF") && start.endsWith("WEBP")) return "webp";
  if (start.startsWith("\xff\xd8\xff")) return "jpg";
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (start.startsWith("GIF8")) return "gif";
  return null;
}

/** Whether a picture moves. */
export function isAnimated(bytes: Uint8Array) {
  switch (detectExtension(bytes)) {
    case "webp":
      return isAnimatedWebp(bytes);
    case "png":
      return isAnimatedPng(bytes);
    case "gif":
      return isAnimatedGif(bytes);
    default:
      return false;
  }
}

/** Counts frames, because a file can say that it's animated and hold only one. */
function isAnimatedWebp(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let frames = 0;
  for (let at = 12; at + 8 <= bytes.length && frames < 2;) {
    if (textAt(bytes, at, 4) === "ANMF") frames++;
    const length = view.getUint32(at + 4, true);
    at += 8 + length + (length % 2); // each part is padded to an even length
  }
  return frames > 1;
}

/** The parts of a PNG, each with its length, type, content and checksum. */
export function* pngChunks(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let start = 8; start + 12 <= bytes.length;) {
    const end = start + 12 + view.getUint32(start);
    if (end > bytes.length) return;
    yield { type: textAt(bytes, start + 4, 4), start, end };
    start = end;
  }
}

function isAnimatedPng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const { type, start, end } of pngChunks(bytes)) {
    // It says how many frames there are, and only counts if it comes before the picture.
    if (type === "acTL") return end - start >= 20 && view.getUint32(start + 8) > 1;
    if (type === "IDAT") return false;
  }
  return false;
}

/** Counts frames, by stepping over everything in them. */
function isAnimatedGif(bytes: Uint8Array) {
  const colors = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let at = 13 + colors(bytes[10]);
  const skipBlocks = () => {
    while (bytes[at]) at += bytes[at] + 1;
    at += 1;
  };
  for (let frames = 0; at < bytes.length;) {
    const kind = bytes[at];
    if (kind === 0x21) at += 2;
    else if (kind === 0x2c) {
      if (++frames > 1) return true;
      at += 11 + colors(bytes[at + 9]);
    } else return false;
    skipBlocks();
  }
  return false;
}
