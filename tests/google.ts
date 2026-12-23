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

/** Answers as Search Console does, once I've let the site read it with `code`. Each day has 100. */
export async function answerAsSearchConsole(request: Request, code: string, site: string) {
  const { origin, pathname } = new URL(request.url);
  if (origin + pathname === "https://oauth2.googleapis.com/token") {
    const form = new URLSearchParams(await request.text());
    if (form.get("code") !== code && form.get("refresh_token") !== "kept") return;
    const scope = "https://www.googleapis.com/auth/webmasters.readonly";
    return Response.json({ access_token: "for-an-hour", refresh_token: "kept", scope });
  }
  if (!request.url.startsWith("https://www.googleapis.com/webmasters/v3/sites")) return;
  if (request.method === "GET") {
    return Response.json({ siteEntry: [{ siteUrl: `${site}/`, permissionLevel: "siteOwner" }] });
  }
  const { dimensions } = await request.json();
  const rows = Array.from({ length: 20 }, (_, index) => {
    const day = new Date(Date.now() - (index + 3) * 86_400_000).toISOString().slice(0, 10);
    const keys = dimensions.includes("page") ? [day, `${site}/`] : [day];
    return { keys, clicks: 5, impressions: 100 };
  });
  return Response.json({ rows });
}
