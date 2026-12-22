import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";

// Each note is one JSON entry in Netlify Blobs. New notes are saved under
// "pending/" and only show on the site once they are moved to "approved/".
interface Note {
  name: string;
  message: string;
  createdAt: string;
}

const MAX_NAME = 60;
const MAX_MESSAGE = 500;
const MAX_PENDING = 200;
const MAX_SHOWN = 100;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const hash = (text: string) => createHash("sha256").update(text).digest();

function isOwner(req: Request) {
  const key = process.env.GUESTBOOK_KEY;
  const given = req.headers.get("authorization")?.replace(/^Bearer /, "");
  return Boolean(key && given && timingSafeEqual(hash(key), hash(given)));
}

const clean = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export default async (req: Request, context: Context) => {
  // Previews get their own notes, so testing never touches the real ones.
  const live = context.deploy?.context === "production";
  const store = getStore({ name: live ? "guestbook" : "guestbook-preview", consistency: "strong" });

  const read = async (prefix: "pending/" | "approved/") => {
    const { blobs } = await store.list({ prefix });
    const keys = blobs.map((blob) => blob.key).sort().reverse().slice(0, MAX_SHOWN);
    const notes = await Promise.all(
      keys.map(async (key) => {
        const note = (await store.get(key, { type: "json" })) as Note | null;
        return note && { id: key.slice(prefix.length), ...note };
      }),
    );
    return notes.filter(Boolean);
  };

  if (req.method === "GET") {
    if (!new URL(req.url).searchParams.has("review")) return json({ notes: await read("approved/") });
    if (!isOwner(req)) return json({ error: "That password isn't right." }, 401);
    return json({ pending: await read("pending/"), approved: await read("approved/") });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return json({ error: "Something was missing. Please try again." }, 400);

  if (req.method === "POST") {
    // People never see the "website" field, so anything in it came from a bot.
    if (clean(body.website)) return json({ ok: true }, 201);

    const name = clean(body.name);
    const message = clean(body.message);
    if (!name || !message) return json({ error: "Please add your name and a note." }, 400);
    if (name.length > MAX_NAME || message.length > MAX_MESSAGE) return json({ error: "That's a bit too long." }, 400);

    const { blobs } = await store.list({ prefix: "pending/" });
    if (blobs.length >= MAX_PENDING) return json({ error: "The guestbook is full right now. Please try later." }, 503);

    const createdAt = new Date().toISOString();
    await store.setJSON(`pending/${createdAt}_${randomUUID()}`, { name, message, createdAt } satisfies Note);
    return json({ ok: true }, 201);
  }

  if (!isOwner(req)) return json({ error: "That password isn't right." }, 401);
  const id = clean(body.id);
  if (!/^[\w.:-]+$/.test(id)) return json({ error: "Unknown note." }, 400);

  if (req.method === "PUT") {
    const note = await store.get(`pending/${id}`, { type: "json" });
    if (!note) return json({ error: "Unknown note." }, 404);
    await store.setJSON(`approved/${id}`, note);
    await store.delete(`pending/${id}`);
    return json({ ok: true });
  }

  if (req.method === "DELETE") {
    await Promise.all([store.delete(`pending/${id}`), store.delete(`approved/${id}`)]);
    return json({ ok: true });
  }

  return json({ error: "Not allowed." }, 405);
};

export const config: Config = {
  path: "/api/guestbook",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
