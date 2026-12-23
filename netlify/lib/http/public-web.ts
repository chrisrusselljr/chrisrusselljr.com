/**
 * Opens web addresses that Claude gives: a picture to copy, or a link to check. They can come from
 * anything it has read, so they must never reach this server's own network. Only ordinary addresses
 * on the public web are opened.
 */
import { lookup, type LookupAddress } from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import { BlockList, isIP } from "node:net";
import { PostError } from "../posts/posts.ts";

const MAX_IMAGE_BYTES = 10_000_000;
const MAX_REDIRECTS = 3;
const PATIENCE = 15_000;

const PRIVATE = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  PRIVATE.addSubnet(network, bits, "ipv4");
}
// Public IPv6 addresses run from 2000 to 3fff. These parts of it can stand for some other address.
for (const [network, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  PRIVATE.addSubnet(network, bits, "ipv6");
}

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !PRIVATE.check(address, "ipv4");
  return family === 6 && /^[23][0-9a-f]{3}:/i.test(address) && !PRIVATE.check(address, "ipv6");
}

const problem = (text: string) => new PostError(text);

/**
 * Finds a name's address and refuses a private one. The connection uses the address checked here, so
 * the name can't point somewhere else a moment later.
 */
const publicOnly: typeof lookup = ((
  name: string,
  options: { all?: boolean },
  done: (error: Error | null, address?: string | LookupAddress[], family?: number) => void,
) => {
  lookup(name, { ...options, all: true }, (error, found) => {
    if (error) return done(error);
    if (!found.length || !found.every(({ address }) => isPublicAddress(address))) {
      return done(problem("That address isn't on the public web."));
    }
    if (options.all) done(null, found);
    else done(null, found[0].address, found[0].family);
  });
}) as typeof lookup;

type FileKind = "image" | "video";

/** A picture at a web address, or whatever else is there. The caller checks which. */
export const fetchImage = (address: string) => fetchFile(address, "image", MAX_IMAGE_BYTES);

/** The same for a video. */
export const fetchVideo = (address: string, most: number) => fetchFile(address, "video", most);

async function fetchFile(address: string, kind: FileKind, most: number): Promise<Buffer> {
  const response = await openPublic(address, {
    accept: `${kind}/*`,
    signal: AbortSignal.timeout(PATIENCE),
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw problem(
      `That address answered with ${response.statusCode}, not ${kind === "image" ? "an image" : "a video"}.`,
    );
  }
  return read(response, kind, most);
}

interface Asked {
  accept: string;
  signal: AbortSignal;
  /** Whether http:// will do. */
  allowHttp?: boolean;
}

/** Follows redirects, and checks each address on the way. The caller has to end the response. */
export async function openPublic(address: string, asked: Asked) {
  let next = address;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = checkAddress(next, asked.allowHttp);
    const response = await open(url, asked);
    const { statusCode = 0, headers } = response;
    if (statusCode < 300 || statusCode >= 400 || !headers.location) return response;
    response.destroy();
    next = URL.parse(headers.location, url)?.href ?? ""; // checkAddress turns down an unreadable one
  }
  throw problem("That address redirects too many times.");
}

function checkAddress(address: string, allowHttp = false) {
  const url = URL.parse(address);
  if (url?.protocol !== "https:" && !(allowHttp && url?.protocol === "http:")) {
    throw problem("Use an address that starts with https://.");
  }
  // A number skips the lookup that checks where a name leads.
  const isNumber = isIP(url.hostname.replace(/^\[|\]$/g, "")) !== 0;
  if (isNumber || url.port || url.username || url.password) {
    throw problem("Use an ordinary web address, with no port, sign-in or IP address.");
  }
  return url;
}

function open(url: URL, { accept, signal }: Asked) {
  const { get } = url.protocol === "https:" ? https : http;
  // Some sites refuse a request that doesn't say what it is.
  const headers = { Accept: accept, "User-Agent": "Mozilla/5.0 (compatible; site tools)" };
  return new Promise<http.IncomingMessage>((resolve, reject) => {
    get(url, { lookup: publicOnly, headers, signal, agent: false }, resolve).on("error", (error) =>
      reject(error instanceof PostError ? error : problem("That address couldn't be reached.")),
    );
  });
}

async function read(response: http.IncomingMessage, kind: FileKind, most: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      size += chunk.length;
      if (size > most) throw problem(`That ${kind} is over ${most / 1_000_000} MB.`);
      chunks.push(chunk);
    }
  } catch (error) {
    throw error instanceof PostError ? error : problem(`That ${kind} stopped arriving partway.`);
  } finally {
    response.destroy();
  }
  return Buffer.concat(chunks);
}
