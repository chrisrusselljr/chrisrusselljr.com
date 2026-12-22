/**
 * Guestbook API, served at /api/guestbook.
 *
 *   GET            approved notes
 *   POST           leave a note, which waits for approval
 *   GET ?review    pending and approved notes   (owner only)
 *   PUT            approve a note               (owner only)
 *   DELETE         delete a note                (owner only)
 *
 * Each note is one JSON entry in Netlify Blobs, keyed by status and time:
 * "pending/<id>" until it is approved, then "approved/<id>".
 */
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";

interface Note {
  name: string;
  message: string;
  createdAt: string;
}

type Status = "pending" | "approved";
type Store = ReturnType<typeof getStore>;

const LIMITS = { name: 60, message: 500, pending: 200, listed: 100 };

export const config: Config = {
  path: "/api/guestbook",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default async function guestbook(request: Request, context: Context): Promise<Response> {
  const store = openStore(context);

  if (request.method === "GET") {
    const isReview = new URL(request.url).searchParams.has("review");
    if (!isReview) return reply({ notes: await listNotes(store, "approved") });
    if (!isOwner(request)) return fail(401, "That password isn't right.");
    return reply({
      pending: await listNotes(store, "pending"),
      approved: await listNotes(store, "approved"),
    });
  }

  const body = await request.json().catch(() => null);
  if (!body) return fail(400, "Something was missing. Please try again.");

  if (request.method === "POST") return addNote(store, body);

  if (!isOwner(request)) return fail(401, "That password isn't right.");
  const id = toText(body.id);

  switch (request.method) {
    case "PUT":
      return approveNote(store, id);
    case "DELETE":
      return deleteNote(store, id);
    default:
      return fail(405, "Not allowed.");
  }
}

async function addNote(store: Store, body: Record<string, unknown>) {
  // "website" is hidden from people, so a value there means a bot filled in the
  // form. Answer as if it worked, so the bot has no reason to try again.
  if (toText(body.website)) return reply({ ok: true }, 201);

  const name = toText(body.name);
  const message = toText(body.message);
  if (!name || !message) return fail(400, "Please add your name and a note.");
  if (name.length > LIMITS.name || message.length > LIMITS.message) {
    return fail(400, "That's a bit too long.");
  }

  // Stops a flood of notes from filling the store before anyone reviews them.
  const { blobs } = await store.list({ prefix: "pending/" });
  if (blobs.length >= LIMITS.pending) {
    return fail(503, "The guestbook is full right now. Please try later.");
  }

  const createdAt = new Date().toISOString();
  const note: Note = { name, message, createdAt };
  await store.setJSON(`pending/${createdAt}_${randomUUID()}`, note);
  return reply({ ok: true }, 201);
}

async function approveNote(store: Store, id: string) {
  const note = await store.get(`pending/${id}`, { type: "json" });
  if (!note) return fail(404, "That note is no longer waiting.");

  // Copy before deleting, so a failure part way through can't lose the note.
  await store.setJSON(`approved/${id}`, note);
  await store.delete(`pending/${id}`);
  return reply({ ok: true });
}

async function deleteNote(store: Store, id: string) {
  await Promise.all([store.delete(`pending/${id}`), store.delete(`approved/${id}`)]);
  return reply({ ok: true });
}

/** Newest first. Keys start with an ISO date, so sorting them sorts by time. */
async function listNotes(store: Store, status: Status) {
  const prefix = `${status}/`;
  const { blobs } = await store.list({ prefix });
  const keys = blobs
    .map((blob) => blob.key)
    .sort()
    .reverse()
    .slice(0, LIMITS.listed);

  const notes = await Promise.all(
    keys.map(async (key) => {
      const note: Note | null = await store.get(key, { type: "json" });
      return note && { id: key.slice(prefix.length), ...note };
    }),
  );
  return notes.filter((note) => note !== null);
}

/** Previews get their own store, so testing never touches the live notes. */
function openStore(context: Context) {
  const isLive = context.deploy?.context === "production";
  return getStore({ name: isLive ? "guestbook" : "guestbook-preview", consistency: "strong" });
}

/** With no GUESTBOOK_KEY set, nobody is the owner and nothing can be approved. */
function isOwner(request: Request) {
  const key = process.env.GUESTBOOK_KEY;
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!key || !given) return false;

  // Equal-length hashes let timingSafeEqual compare passwords of any length.
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(key), hash(given));
}

function toText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function reply(data: object, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function fail(status: number, error: string) {
  return reply({ error }, status);
}
