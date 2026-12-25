/** Temporary, for a preview only: shows the caller what the site would tell Footfall about them. */
import type { Config, Context } from "@netlify/functions";
import { isCounted } from "../lib/stats/counted.ts";
import { sendVisit } from "../lib/stats/footfall.ts";

export const config: Config = { path: "/api/check-address", method: ["GET", "POST"] };

const copy = crypto.randomUUID().slice(0, 4);
let calls = 0;

export default async (request: Request, context: Context) => {
  const call = ++calls;
  const first = context.ip;
  await isCounted(request, context);
  const text = await request.text();
  const afterWaiting = context.ip;

  const realFetch = globalThis.fetch;
  let sent: unknown;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(String(options?.body)).visitor;
    return new Response(null, { status: 204 });
  };
  const before = { ...process.env };
  Object.assign(process.env, {
    FOOTFALL_URL: "https://footfall.test",
    FOOTFALL_SEND_KEY: "not-a-real-key-to-send",
    FOOTFALL_OWNER_KEY: "not-a-real-key-to-read",
  });
  try {
    const live = Object.create(context, { deploy: { value: { context: "production" } } });
    await sendVisit(request, live, { events: [{ kind: "view", name: "/" }] });
  } finally {
    globalThis.fetch = realFetch;
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("FOOTFALL_") && !(name in before)) delete process.env[name];
    }
  }
  const header = request.headers.get("x-nf-client-connection-ip");
  // Every header with something that looks like an address, and the names of the rest.
  const all = [...request.headers];
  const withAddress = Object.fromEntries(
    all.filter(([, value]) => /\d+\.\d+\.\d+\.\d+/.test(value)),
  );
  const names = all.map(([name]) => name);
  const geo = context.geo;
  return Response.json({
    withAddress,
    names,
    geo,
    copy,
    call,
    first,
    header,
    afterWaiting,
    sent,
    sentText: text.length,
  });
};
