/**
 * What the tests need to sign in: a shortcut for tests about something else, and a make-believe
 * security key for tests about signing in, which signs challenges the way a real one does.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { Context } from "@netlify/functions";
import { openAccounts, OWNER_ID, type Role } from "../../netlify/lib/accounts/accounts.ts";
import { startSession } from "../../netlify/lib/accounts/auth.ts";
import { OWNER } from "../../src/config.ts";

/** Skips the passkey, and returns the cookie of someone who's just signed in. */
export async function signInAs(role: Role, context: Context, name = OWNER) {
  const id = role === "owner" ? OWNER_ID : `test-${name.toLowerCase()}`;
  const person = { id, name, role, createdAt: new Date().toISOString(), passkeys: [] };
  await openAccounts(context).add(person);
  return (await startSession(person, context)).split(";")[0];
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest();
const base64url = (data: Uint8Array) => Buffer.from(data).toString("base64url");

/** Just enough CBOR for a public key and its wrapper. */
function cbor(value: number | string | Uint8Array | Map<unknown, unknown>): Buffer {
  const head = (type: number, size: number) =>
    size < 24
      ? Buffer.from([(type << 5) | size])
      : size < 256
        ? Buffer.from([(type << 5) | 24, size])
        : Buffer.from([(type << 5) | 25, size >> 8, size & 255]);
  if (typeof value === "number") return value < 0 ? head(1, -1 - value) : head(0, value);
  if (typeof value === "string") return Buffer.concat([head(3, value.length), Buffer.from(value)]);
  if (value instanceof Map) {
    const parts = [...value].flat().map((part) => cbor(part as number));
    return Buffer.concat([head(5, value.size), ...parts]);
  }
  return Buffer.concat([head(2, value.length), value]);
}

interface Options {
  challenge: string;
  rpId?: string;
  rp?: { id?: string };
  user?: { id: string };
}
interface Quirks {
  /** The page that asked, when it isn't the real one. */
  origin?: string;
  /** Whether a fingerprint, face or PIN was checked. */
  verified?: boolean;
}

export function makeKey(origin: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const id = randomBytes(32);
  let user = "";
  let counter = 0;

  const clientData = (type: string, challenge: string, from: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: from, crossOrigin: false }));
  function authData(host: string, verified: boolean, extra = Buffer.alloc(0)) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++counter);
    const flags = 0x01 | (verified ? 0x04 : 0) | (extra.length ? 0x40 : 0);
    return Buffer.concat([sha256(host), Buffer.from([flags]), count, extra]);
  }
  const answer = (response: object) => ({
    id: base64url(id),
    rawId: base64url(id),
    type: "public-key",
    clientExtensionResults: {},
    response,
  });

  return {
    id: base64url(id),
    /** Goes back to an earlier count, as a copy of the key would. */
    rewind: () => (counter = 0),

    create(options: Options, { origin: from = origin, verified = true }: Quirks = {}) {
      user = options.user!.id;
      const cose = new Map<number, number | Buffer>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(x!, "base64url")],
        [-3, Buffer.from(y!, "base64url")],
      ]);
      const credential = Buffer.concat([
        Buffer.alloc(16),
        Buffer.from([0, id.length]),
        id,
        cbor(cose),
      ]);
      const attestation = new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData(options.rp!.id!, verified, credential)],
      ]);
      return answer({
        clientDataJSON: base64url(clientData("webauthn.create", options.challenge, from)),
        attestationObject: base64url(cbor(attestation)),
        transports: ["usb", "nfc"],
      });
    },

    use(options: Options, { origin: from = origin, verified = true }: Quirks = {}) {
      const client = clientData("webauthn.get", options.challenge, from);
      const data = authData(options.rpId!, verified);
      return answer({
        clientDataJSON: base64url(client),
        authenticatorData: base64url(data),
        signature: base64url(sign("sha256", Buffer.concat([data, sha256(client)]), privateKey)),
        userHandle: user,
      });
    },
  };
}
