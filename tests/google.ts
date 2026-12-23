/** Stands in for Google, so that tests can sign visitors in without an account or a network. */
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const real = await generateKeyPair("RS256");
const stranger = await generateKeyPair("RS256");
const keys = [{ ...(await exportJWK(real.publicKey)), kid: "test", alg: "RS256", use: "sig" }];

export const ada = {
  sub: "1",
  name: "Ada Lovelace",
  email: "ada@example.com",
  email_verified: true,
  picture: "https://lh3.googleusercontent.com/a/ada=s96-c",
};

/** The smallest picture there is. */
export const PICTURE = Buffer.from("R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=", "base64");

/** An answer as Google signs it, or with `isForged`, as anyone else could. */
export async function idToken(claims: Record<string, unknown>, isForged = false) {
  const { privateKey } = isForged ? stranger : real;
  return new SignJWT({ iss: "https://accounts.google.com", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuedAt()
    .setExpirationTime((claims.exp as number) ?? "1h")
    .sign(privateKey);
}

/** Answers a request that was meant for Google, or returns undefined if it wasn't. */
export async function answerAsGoogle(url: string, giveToken: () => Promise<string>) {
  if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys });
  if (url === ada.picture) {
    return new Response(PICTURE, { headers: { "Content-Type": "image/gif" } });
  }
  if (url === "https://oauth2.googleapis.com/token") {
    return Response.json({ id_token: await giveToken() });
  }
}
