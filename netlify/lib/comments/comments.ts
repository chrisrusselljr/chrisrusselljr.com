/**
 * What people say about my projects, here and in other places, and what I'll answer.
 *
 *   found/<source>    what the last check of one source found (collect.ts), or what my Claude added
 *   answers           by comment: the reply that's prepared, a note for me, and whether I'm done
 *   checks/<source>   when it was last read, and what went wrong if it wasn't
 *
 * Replies under my own posts stay where they are, and only their answers are kept here. Every check
 * replaces what the one before it found, so a comment that its writer deletes is gone from here too.
 */
import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { z } from "zod";
import { FILE_POSTS } from "../../../src/file-posts.ts";
import { PLACES, placeAt } from "../../../src/lib/places.ts";
import { isLive, type Site } from "../accounts/auth.ts";
import { openBlog } from "../posts/posts.ts";
import { openReplies, replyAsAuthor, type StoredReply } from "../visitors/replies.ts";

/** The ones that are read by themselves. My Claude adds the rest. */
export const CHECKED = ["hacker-news", "github"] as const;
export type Checked = (typeof CHECKED)[number];
const ADDED = "added";
type Source = Checked | typeof ADDED;

const DAY = 86_400_000;
/** Older comments are forgotten, because nobody expects an answer by then. */
export const KEPT_DAYS = 60;
export const keptSince = () => new Date(Date.now() - KEPT_DAYS * DAY).toISOString();
const MAX_COMMENTS = 500;
const MAX_TEXT = 5000;

/** Something about a comment that can be fixed. The message is shown as it is. */
export class CommentError extends Error {}

export interface Comment {
  id: string;
  /** From PLACES, or "site" for a reply under one of my posts. */
  place: string;
  url: string;
  author: string;
  text: string;
  at: string;
  /** What it was said about, such as the title of my post there. */
  about: string;
  /** The place itself shows that I answered, or that nothing is left to answer. */
  isAnswered?: boolean;
}

/** A comment that a check can't reach. The place is worked out from its address. */
export const NewComment = z.object({
  url: z.url({ protocol: /^https$/, error: "Use the comment's full address." }).max(500),
  author: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1).max(MAX_TEXT),
  at: z.iso.datetime({ offset: true }),
  about: z.string().trim().max(300).default(""),
});
export type NewComment = z.infer<typeof NewComment>;

/** Changes what's prepared for one comment. Whatever is left out stays as it was. */
export const Answer = z.object({
  id: z.string().min(1).max(300),
  reply: z.string().trim().max(10_000).optional(),
  /** What I should know before I answer. It's never part of the reply. */
  note: z.string().trim().max(2000).optional(),
  isDone: z.boolean().optional(),
  /** The savedAt of what this replaces, if there was anything. It stops overwrites. */
  replaces: z.string().max(40).optional(),
});
export type Answer = z.infer<typeof Answer>;

interface SavedAnswer {
  reply: string;
  note: string;
  isDone?: boolean;
  /** When its words last changed. Missing if there have never been any. */
  savedAt?: string;
}
interface Check {
  readAt?: string;
  problem?: string;
}

export interface Listed extends Comment {
  placeName: string;
  /** Its place doesn't allow AI-written replies, so my Claude can only leave me a note. */
  isByHand: boolean;
  isDone: boolean;
  answer?: Pick<SavedAnswer, "reply" | "note" | "savedAt">;
}
export interface Comments {
  /** Those that wait for me, the oldest first, and then the rest, the newest first. */
  comments: Listed[];
  checks: Record<Checked, Check>;
}

const placeNamed = (id: string) => PLACES.find((place) => place.id === id);
const isByHand = (place: string) => Boolean(placeNamed(place)?.answersByHand);
export const idFor = (url: string) => createHash("sha256").update(url).digest("hex").slice(0, 16);

/** Previews get their own store, so testing never touches the real ones. */
export function openComments(site: Site) {
  const store = getStore({
    name: isLive(site) ? "comments" : "comments-preview",
    consistency: "strong",
  });

  const read = async <T>(key: string, empty: T): Promise<T> =>
    (await store.get(key, { type: "json" })) ?? empty;

  /** Changes one entry, and tries again if another change got in first. */
  async function change<T>(key: string, empty: T, edit: (value: T) => T) {
    for (let tries = 0; tries < 5; tries++) {
      const entry = await store.getWithMetadata(key, { type: "json" });
      const condition = entry?.etag ? { onlyIfMatch: entry.etag } : { onlyIfNew: true as const };
      const { modified } = await store.setJSON(key, edit(entry?.data ?? empty), condition);
      if (modified) return;
    }
    throw new Error("The comments kept changing.");
  }

  const readFound = async (source: Source) =>
    (await read<Comment[]>(`found/${source}`, [])).filter(({ at }) => at > keptSince());

  const readAnswers = () => read<Record<string, SavedAnswer>>("answers", {});

  async function listOutside() {
    const found = await Promise.all(
      [...CHECKED, ADDED].map((source) => readFound(source as Source)),
    );
    return found.flat();
  }

  return {
    listOutside,
    readAnswers,
    async readChecks() {
      const checks = CHECKED.map(async (source) => [
        source,
        await read<Check>(`checks/${source}`, {}),
      ]);
      return Object.fromEntries(await Promise.all(checks)) as Comments["checks"];
    },

    /** Replaces what a source had. */
    async saveFound(source: Checked, comments: Comment[]) {
      const newest = comments.toSorted((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_COMMENTS);
      await store.setJSON(`found/${source}`, newest);
      await store.setJSON(`checks/${source}`, { readAt: new Date().toISOString() });
    },

    /** Keeps what's there, and says why there's nothing newer. */
    saveProblem: (source: Checked, problem: string) =>
      change<Check>(`checks/${source}`, {}, (check) => ({ ...check, problem })),

    /** Adds comments by hand. One that's sent again takes the place of the first. */
    async add(comments: NewComment[]) {
      const added = comments.map((comment): Comment => {
        const place = placeAt(comment.url);
        if (!place) throw new CommentError(`${comment.url} isn't at a place that's known here.`);
        if ((CHECKED as readonly string[]).includes(place.id)) {
          throw new CommentError(`Comments on ${place.name} arrive by themselves.`);
        }
        const at = new Date(comment.at).toISOString();
        return { ...comment, at, place: place.id, id: idFor(comment.url) };
      });
      await change<Comment[]>(`found/${ADDED}`, [], (before) => {
        const byId = new Map([...before, ...added].map((comment) => [comment.id, comment]));
        return [...byId.values()]
          .filter(({ at }) => at > keptSince())
          .sort((a, b) => b.at.localeCompare(a.at))
          .slice(0, MAX_COMMENTS);
      });
      return added.map(({ id }) => id);
    },

    /** Only for a comment that's there. The caller checks that. */
    async saveAnswer({ id, replaces, ...changes }: Answer, known: Set<string>) {
      const hasWords = (changes.reply ?? changes.note) !== undefined;
      let savedAt: string | undefined;
      await change<Record<string, SavedAnswer>>("answers", {}, (answers) => {
        const before = answers[id];
        if (hasWords && before?.savedAt !== replaces) {
          throw new CommentError("This reply changed since you read it. Read it again first.");
        }
        // Only for its words, so that pressing Done can't get in the way of a reply that's being saved.
        savedAt = hasWords ? new Date().toISOString() : before?.savedAt;
        const kept = Object.entries(answers).filter(([other]) => known.has(other));
        const next = { ...(before ?? { reply: "", note: "" }), ...changes, savedAt };
        return { ...Object.fromEntries(kept), [id]: next };
      });
      return savedAt;
    },
  };
}

/** Replies under my posts that aren't mine. One counts as answered once I've replied after it. */
async function listFromSite(context: Context): Promise<Comment[]> {
  const [replies, posts] = await Promise.all([
    openReplies(context).listAll(),
    openBlog(context).list(),
  ]);
  const titles = new Map(Object.entries(FILE_POSTS));
  for (const { slug, firstSlug, title } of posts) titles.set(firstSlug ?? slug, title);
  const isMine = ({ kind }: StoredReply) => kind === "author";
  return replies
    .filter((reply) => !isMine(reply) && reply.createdAt > keptSince())
    .map((reply) => ({
      id: reply.id,
      place: "site",
      url: `/blog/${reply.post}/#replies`,
      author: reply.kind === "agent" ? `${reply.name}, an AI agent` : reply.name,
      text: reply.message,
      at: reply.createdAt,
      about: titles.get(reply.post) ?? reply.post,
      isAnswered: replies.some(
        (other) => isMine(other) && other.post === reply.post && other.createdAt > reply.createdAt,
      ),
    }));
}

const listAll = async (context: Context) =>
  (await Promise.all([openComments(context).listOutside(), listFromSite(context)])).flat();

export async function describeComments(context: Context): Promise<Comments> {
  const comments = openComments(context);
  const [all, answers, checks] = await Promise.all([
    listAll(context),
    comments.readAnswers(),
    comments.readChecks(),
  ]);
  const listed = all.map((comment): Listed => {
    const { isDone, ...answer } = answers[comment.id] ?? {};
    return {
      ...comment,
      placeName: placeNamed(comment.place)?.name ?? "Your site",
      isByHand: isByHand(comment.place),
      isDone: isDone ?? comment.isAnswered ?? false,
      ...(answer.savedAt && { answer: answer as SavedAnswer }),
    };
  });
  const oldest = (a: Listed, b: Listed) => a.at.localeCompare(b.at);
  return {
    comments: [
      ...listed.filter(({ isDone }) => !isDone).sort(oldest),
      ...listed.filter(({ isDone }) => isDone).sort((a, b) => oldest(b, a)),
    ],
    checks,
  };
}

/** An app can't write a reply for a place that only takes what people wrote themselves. */
export async function prepareAnswer(answer: Answer, context: Context, isApp = false) {
  const all = await listAll(context);
  const comment = all.find(({ id }) => id === answer.id);
  if (!comment) throw new CommentError("That comment isn't here any more.");
  if (isApp && answer.reply && isByHand(comment.place)) {
    throw new CommentError(
      `${placeNamed(comment.place)!.name} doesn't allow AI-written replies. Put facts in note instead, not sentences to copy.`,
    );
  }
  return openComments(context).saveAnswer(answer, new Set(all.map(({ id }) => id)));
}

/** Puts my reply under my post. Only I can press the button for it. */
export async function postOnSite(id: string, message: string, context: Context) {
  const comment = (await listFromSite(context)).find((comment) => comment.id === id);
  if (!comment) throw new CommentError("That reply isn't on your site any more.");
  await replyAsAuthor({ post: id.split("/")[0], message }, context);
  await prepareAnswer({ id, isDone: true }, context);
}
