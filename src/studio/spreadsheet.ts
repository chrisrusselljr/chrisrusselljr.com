/** Reads the words and numbers in an .xlsx file, which is a zip of XML files. Formatting is ignored. */

const MAX_BYTES = 5_000_000;
/** A small zip can hold far more than this, which would freeze the page. */
const MAX_UNPACKED = 50_000_000;
const LOCAL_HEADER = 30;

class TooBig extends Error {
  constructor() {
    super("That file is too big to be a LinkedIn export.");
  }
}

/** Each sheet's rows, by the sheet's name. Empty cells are empty strings. */
export async function readSpreadsheet(file: Blob) {
  if (file.size > MAX_BYTES) throw new TooBig();
  const parts = await unzip(new Uint8Array(await file.arrayBuffer())).catch((error) => {
    if (error instanceof TooBig) throw error;
    throw new Error("That file is damaged or cut off. Please export it again.");
  });
  const workbook = parts.get("xl/workbook.xml");
  if (!workbook) throw new Error("That isn’t an .xlsx file.");

  const files = new Map(
    tags(parts.get("xl/_rels/workbook.xml.rels") ?? "", "Relationship").map(({ attributes }) => [
      attributes.Id,
      attributes.Target.replace(/^\/?(xl\/)?/, "xl/"),
    ]),
  );
  const shared = tags(parts.get("xl/sharedStrings.xml") ?? "", "si").map(({ inside }) =>
    textOf(inside),
  );
  return new Map(
    tags(workbook, "sheet").map(({ attributes }) => [
      attributes.name,
      readRows(parts.get(files.get(attributes["r:id"]) ?? "") ?? "", shared),
    ]),
  );
}

function readRows(sheet: string, shared: string[]) {
  return tags(sheet, "row").map(({ inside }) => {
    const row: string[] = [];
    for (const { attributes, inside: cell } of tags(inside, "c")) {
      const value = tags(cell, "v")[0]?.inside ?? "";
      const column = attributes.r ? columnOf(attributes.r) : row.length;
      if (attributes.t === "s") row[column] = shared[Number(value)] ?? "";
      else row[column] = attributes.t === "inlineStr" ? textOf(cell) : unescape(value);
    }
    return Array.from(row, (value) => (value ?? "").trim());
  });
}

/** "C7" is in column 2, counting from 0. */
const columnOf = (cell: string) =>
  [...cell.replace(/\d+/, "")].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

const textOf = (xml: string) =>
  tags(xml, "t")
    .map(({ inside }) => unescape(inside))
    .join("");

/** Spreadsheets only use plain, unnested tags for these, so this doesn't need a whole XML parser. */
function tags(xml: string, name: string) {
  const pattern = new RegExp(
    `<(?:\\w+:)?${name}((?:\\s[^>]*?)?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`,
    "g",
  );
  return [...xml.matchAll(pattern)].map(([, attributes, inside = ""]) => ({
    attributes: Object.fromEntries(
      [...attributes.matchAll(/([\w:]+)="([^"]*)"/g)].map(([, key, value]) => [
        key,
        unescape(value),
      ]),
    ) as Record<string, string>,
    inside,
  }));
}

const unescape = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Every XML file in a zip, by its name. The list of them is at the end of the zip. */
async function unzip(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer);
  const parts = new Map<string, string>();
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return parts;

  let unpacked = 0;
  const limit = () =>
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        unpacked += chunk.length;
        if (unpacked > MAX_UNPACKED) throw new TooBig();
        controller.enqueue(chunk);
      },
    });

  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = view.getUint32(at + 42, true);
    // The name and extras are listed again before the data, and can be another length there.
    const data =
      start + LOCAL_HEADER + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
    const packed = new Blob([bytes.subarray(data, data + view.getUint32(at + 20, true))]);
    if (/\.(xml|rels)$/.test(name)) {
      const isPacked = view.getUint16(at + 10, true) === 8;
      const stream = isPacked
        ? packed.stream().pipeThrough(new DecompressionStream("deflate-raw"))
        : packed.stream();
      parts.set(name, await new Response(stream.pipeThrough(limit())).text());
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return parts;
}
