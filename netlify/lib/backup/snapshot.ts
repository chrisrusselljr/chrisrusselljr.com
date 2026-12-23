/**
 * One night's backup, as a file: lines of JSON, compressed with gzip and locked with age.
 *
 *   {"format":1,"takenAt":"...","entries":123}                       the first line
 *   {"store":"blog","key":"drafts/1","metadata":{},"text":"..."}     an entry
 *   {"store":"blog","key":"images/a.webp","metadata":{},"copy":"..."}   one that's in a file of its own
 *
 * An entry that isn't text has "base64" instead. Without this code, the file still opens with
 * `age --decrypt -i key.txt <file> | gunzip`.
 */
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { Decrypter, Encrypter } from "age-encryption";
import { z } from "zod";

const Header = z.object({ format: z.literal(1), takenAt: z.iso.datetime(), entries: z.int() });

const About = z.object({
  store: z.string().min(1),
  key: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()),
});
const SmallEntry = About.extend({ bytes: z.instanceof(Uint8Array) });
const LargeEntry = About.extend({ copy: z.string().regex(/^[\da-f]{64}$/) });
export type SmallEntry = z.infer<typeof SmallEntry>;
export type LargeEntry = z.infer<typeof LargeEntry>;
export type Entry = SmallEntry | LargeEntry;

const Line = z.union([
  LargeEntry,
  About.extend({ text: z.string() }).transform(({ text, ...about }) => ({
    ...about,
    bytes: new Uint8Array(Buffer.from(text, "utf8")),
  })),
  About.extend({ base64: z.base64() }).transform(({ base64, ...about }) => ({
    ...about,
    bytes: new Uint8Array(Buffer.from(base64, "base64")),
  })),
]);

export interface Snapshot {
  takenAt: string;
  entries: Entry[];
}

export async function lock(bytes: Uint8Array, publicKey: string) {
  const encrypter = new Encrypter();
  encrypter.addRecipient(publicKey);
  return encrypter.encrypt(bytes);
}

/** Fails if the key is wrong, or if even one byte has changed or is missing. */
export async function unlock(bytes: Uint8Array, privateKey: string) {
  const decrypter = new Decrypter();
  decrypter.addIdentity(privateKey);
  return decrypter.decrypt(bytes);
}

/** As text when it is text, so that a person can read the file. */
function describeBytes(bytes: Uint8Array) {
  const buffer = Buffer.from(bytes);
  const text = buffer.toString("utf8");
  return Buffer.from(text, "utf8").equals(buffer)
    ? { text }
    : { base64: buffer.toString("base64") };
}

export async function packSnapshot({ takenAt, entries }: Snapshot, publicKey: string) {
  const header: z.infer<typeof Header> = { format: 1, takenAt, entries: entries.length };
  const lines = entries.map((entry) => {
    if ("copy" in entry) return entry;
    const { bytes, ...about } = entry;
    return { ...about, ...describeBytes(bytes) };
  });
  const text = [header, ...lines].map((line) => JSON.stringify(line)).join("\n");
  return lock(await promisify(gzip)(text), publicKey);
}

export async function unpackSnapshot(file: Uint8Array, privateKey: string): Promise<Snapshot> {
  const text = (await promisify(gunzip)(await unlock(file, privateKey))).toString("utf8");
  const [first, ...lines] = text.split("\n");
  const header = Header.parse(JSON.parse(first));
  const entries = lines.map((line) => Line.parse(JSON.parse(line)));
  if (entries.length !== header.entries) {
    throw new Error(
      `This backup should have ${header.entries} entries, but has ${entries.length}.`,
    );
  }
  return { takenAt: header.takenAt, entries };
}
