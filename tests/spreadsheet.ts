/** Makes a small .xlsx file, the way a spreadsheet app would, for the tests to read back. */
import { deflateRawSync } from "node:zlib";

export function makeSpreadsheet(sheets: Record<string, string[][]>) {
  const names = Object.keys(sheets);
  const strings = [...new Set(Object.values(sheets).flat(2))];
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const list = (make: (name: string, number: number) => string) =>
    names.map((name, index) => make(name, index + 1)).join("");
  const row = (cells: string[], number: number) =>
    `<row r="${number}">${cells
      .map((cell, column) =>
        cell
          ? `<c r="${String.fromCharCode(65 + column)}${number}" t="s"><v>${strings.indexOf(cell)}</v></c>`
          : "",
      )
      .join("")}</row>`;
  return zip({
    "xl/workbook.xml": `<workbook><sheets>${list((name, id) => `<sheet name="${name}" sheetId="${id}" r:id="rId${id}"/>`)}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${list((_, id) => `<Relationship Id="rId${id}" Target="worksheets/sheet${id}.xml"/>`)}</Relationships>`,
    "xl/sharedStrings.xml": `<sst>${strings.map((text) => `<si><t>${escape(text)}</t></si>`).join("")}</sst>`,
    ...Object.fromEntries(
      names.map((name, index) => [
        `xl/worksheets/sheet${index + 1}.xml`,
        `<worksheet><sheetData>${sheets[name].map((cells, at) => row(cells, at + 1)).join("")}</sheetData></worksheet>`,
      ]),
    ),
  });
}

/** Leaves the checksums empty, because the reader doesn't look at them. */
function zip(files: Record<string, string>) {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(name), data);
    index.push(entry, Buffer.from(name));
    at += local.length + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(at, 16);
  return new Blob([Buffer.concat([...parts, ...index, end])]);
}
