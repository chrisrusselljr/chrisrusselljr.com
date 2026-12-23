/**
 * Reads just enough of an MP4 to know its size, that browsers can play it, and what it hides. An MP4
 * is made of boxes, and each starts with its length and a four-letter type.
 */
import { PostError } from "./posts.ts";

interface Box {
  type: string;
  /** Where its type is, so that it can be changed. */
  typeAt: number;
  start: number;
  end: number;
}

/** Boxes that can say where and with what a video was filmed. "free" ones may hold leftovers. */
const HIDDEN_DETAILS = ["udta", "meta", "uuid", "free", "skip"];

/** How to turn nearly any video into one this takes. */
export const CONVERT =
  "ffmpeg -i input.mov -map 0:v:0 -map 0:a:0? -map_metadata -1 -c:v libx264 -crf 26 " +
  "-pix_fmt yuv420p -vf \"scale='min(1280,iw)':-2\" -c:a aac -movflags +faststart video.mp4";

const damaged = () =>
  new PostError("That video is damaged, or part of it is missing. Send it again.");

function boxesIn(bytes: Buffer, start = 0, end = bytes.length): Box[] {
  const found: Box[] = [];
  for (let at = start; at < end;) {
    if (at + 8 > end) throw damaged();
    let length = bytes.readUInt32BE(at);
    let header = 8;
    if (length === 1) {
      if (at + 16 > end) throw damaged();
      length = Number(bytes.readBigUInt64BE(at + 8));
      header = 16;
    } else if (length === 0) length = end - at; // it runs to the end
    if (length < header || at + length > end) throw damaged();
    const type = bytes.toString("latin1", at + 4, at + 8);
    found.push({ type, typeAt: at + 4, start: at + header, end: at + length });
    at += length;
  }
  return found;
}

/**
 * Checks a video and empties the boxes with hidden details, in place. Each keeps its length, because
 * the rest of the file is found by counting from the start.
 */
export function prepareVideo(bytes: Buffer) {
  if (bytes.toString("latin1", 4, 8) !== "ftyp") throw new PostError("That isn't an MP4 video.");
  if (bytes.toString("latin1", 8, 12) === "qt  ") {
    throw new PostError(
      `That's a QuickTime movie. Convert it to MP4 first, such as with: ${CONVERT}`,
    );
  }
  try {
    return checkBoxes(bytes);
  } catch (error) {
    throw error instanceof RangeError ? damaged() : error; // it ended in the middle of something
  }
}

function checkBoxes(bytes: Buffer) {
  const hide = (boxes: Box[]) => {
    for (const { type, typeAt, start, end } of boxes) {
      if (!HIDDEN_DETAILS.includes(type)) continue;
      bytes.write("free", typeAt, "latin1");
      bytes.fill(0, start, end);
    }
  };
  const inside = (boxes: Box[], type: string) => {
    const box = boxes.find((box) => box.type === type);
    return box ? boxesIn(bytes, box.start, box.end) : [];
  };

  const top = boxesIn(bytes);
  hide(top);
  const movie = inside(top, "moov");
  hide(movie);

  let size: { width: number; height: number } | undefined;
  for (const track of movie.filter(({ type }) => type === "trak")) {
    const parts = boxesIn(bytes, track.start, track.end);
    hide(parts);
    const media = inside(parts, "mdia");
    const handler = media.find(({ type }) => type === "hdlr");
    const kind = handler && bytes.toString("latin1", handler.start + 8, handler.start + 12);
    // A drone can write its position as subtitles, for one.
    if (kind !== "vide" && kind !== "soun") {
      throw new PostError(
        `That video holds more than picture and sound, which can say where it was filmed. Take the rest out with: ${CONVERT}`,
      );
    }
    if (kind === "soun" || size) continue;

    const table = inside(inside(media, "minf"), "stbl").find(({ type }) => type === "stsd");
    const codec = table && bytes.toString("latin1", table.start + 12, table.start + 16);
    if (codec !== "avc1" && codec !== "avc3") {
      throw new PostError(
        `Not every browser can play that kind of video. Convert it to H.264 first, such as with: ${CONVERT}`,
      );
    }
    const header = parts.find(({ type }) => type === "tkhd");
    if (header) size = shownSize(bytes, header.start);
  }
  if (!size?.width || !size.height) throw new PostError("There's no picture in that video.");
  return size;
}

/** A phone films sideways and notes which way is up, so the sides may have to be swapped. */
function shownSize(bytes: Buffer, start: number) {
  const matrix = start + (bytes[start] === 1 ? 52 : 40); // newer files have longer dates
  const isSideways = bytes.readInt32BE(matrix) === 0;
  const [width, height] = [bytes.readUInt32BE(matrix + 36), bytes.readUInt32BE(matrix + 40)].map(
    (side) => Math.round(side / 65536), // the last 16 bits are a fraction
  );
  return isSideways ? { width: height, height: width } : { width, height };
}
