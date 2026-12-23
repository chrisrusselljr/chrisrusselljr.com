/** A stand-in for the storage that backups go to, which speaks just enough S3. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Returns what it holds, the settings that lead to it, and what stops it. */
export async function startVault(publicKey: string) {
  const files = new Map<string, Buffer>();
  const state = {
    /** Set to make it refuse everything, like a wrong password would. */
    isRefusing: false,
    /** Set to make it take requests and never answer. */
    isStuck: false,
  };

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const url = new URL(request.url!, "http://vault.test");
    const name = decodeURIComponent(url.pathname).replace(/^\/backups\/?/, "");
    const send = (status: number, body: string | Buffer = "") =>
      response.writeHead(status, { "Content-Type": "application/xml" }).end(body);

    if (state.isStuck) return;
    if (state.isRefusing) return send(403, "<Error><Code>AccessDenied</Code></Error>");
    if (request.method === "PUT") {
      files.set(name, Buffer.concat(chunks));
      return send(200);
    }
    if (name) {
      const file = files.get(name);
      return file ? send(200, file) : send(404, "<Error><Code>NoSuchKey</Code></Error>");
    }
    // Two at a time, so that reading every page is tested too.
    const prefix = url.searchParams.get("prefix") ?? "";
    const all = [...files.keys()].filter((key) => key.startsWith(prefix)).sort();
    const from = Number(url.searchParams.get("continuation-token") ?? 0);
    const keys = all.slice(from, from + 2).map((key) => `<Contents><Key>${key}</Key></Contents>`);
    const more = from + 2 < all.length;
    const next = more ? `<NextContinuationToken>${from + 2}</NextContinuationToken>` : "";
    send(
      200,
      `<ListBucketResult><IsTruncated>${more}</IsTruncated>${next}${keys.join("")}</ListBucketResult>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const settings = {
    BACKUP_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    BACKUP_BUCKET: "backups",
    BACKUP_ACCESS_KEY_ID: "test",
    BACKUP_SECRET_ACCESS_KEY: "test",
    BACKUP_PUBLIC_KEY: publicKey,
  };
  const stop = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return { files, state, settings, stop };
}
