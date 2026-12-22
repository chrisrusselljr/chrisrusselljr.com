/**
 * Image names and types. A name looks like <uuid>-1600x900.webp, so pages can reserve
 * the right space for an image before it loads.
 */
// Netlify limits a function's request to 6 MB, and encoding uses up part of that.
export const MAX_BYTES = 4_000_000;

const NAME = "[0-9a-f-]{36}-\\d{1,5}x\\d{1,5}\\.(?:webp|jpg|png|gif)";
const LINK = new RegExp(`/media/(${NAME})`, "g");

const TYPES: Record<string, string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
};

export const isImageName = (name: string) => new RegExp(`^${NAME}$`).test(name);
export const imageType = (name: string) => TYPES[name.split(".").pop()!];

export const imagesIn = (markdown: string) => [...markdown.matchAll(LINK)].map((m) => m[1]);
export const imageAltsIn = (markdown: string) =>
  [...markdown.matchAll(/!\[([^\]]*)\]\(/g)].map((m) => m[1].trim());

export const newImageName = (width: number, height: number, extension: string) =>
  `${crypto.randomUUID()}-${width}x${height}.${extension}`;

export function imageSize(path: string) {
  const size = path.match(/-(\d+)x(\d+)\.\w+$/);
  return size && { width: Number(size[1]), height: Number(size[2]) };
}

/** The file's real type, judged by its first bytes and not by what the upload claims. */
export function detectExtension(bytes: Uint8Array) {
  const start = Buffer.from(bytes.subarray(0, 12)).toString("latin1");
  if (start.startsWith("RIFF") && start.endsWith("WEBP")) return "webp";
  if (start.startsWith("\xff\xd8\xff")) return "jpg";
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (start.startsWith("GIF8")) return "gif";
  return null;
}
