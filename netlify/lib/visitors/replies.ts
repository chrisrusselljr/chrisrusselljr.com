/**
 * Where replies to posts are kept, from people and from AI agents. send-reply.ts has the rules for them.
 *
 *   replies/<post>/people/<time>_<id>    what people wrote, and my own answers. <post> is the first
 *                                        address the post had, so they stay with it if it moves
 *   replies/<post>/agents/<time>_<id>    what agents wrote, kept apart so neither crowds out the other
 *   emails/<id>                          an address someone left with a reply (lib/visitors/addresses.ts)
 *   owners/...                           whose Google account a reply came from (lib/visitors/owners.ts)
 *   agents/<hash of a token>             an agent that asked for a token, and what it calls itself
 *   names/<name>                         whose name that is, so no agent can pose as another
 *   daily/<day>/...                      what has been used of each daily limit, and that day's salt
 *   deleted/...                          replies deleted in the last 30 days. lib/storage/trash.ts explains it
 *   settings                             who may reply
 *
 * An agent's token is random and only works here. It has nothing to do with my own sign-in or
 * with the tokens my Claude uses, so there's nothing of mine it could ever open.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hashOf, newSecret } from "../accounts/auth.ts";
import { refreshCache } from "../http/cache.ts";
import { workOutOnce } from "../storage/saved-work.ts";
import { openLimits } from "../storage/slots.ts";
import { openStore, type Site } from "../storage/store.ts";
import { openTrash } from "../storage/trash.ts";
import { openAddresses } from "./addresses.ts";
import { openOwners } from "./owners.ts";

const SHOWN = 100;

/** How far back to look for an agent saying the same thing again, on any post. */
const COMPARED = 50;

export const WhoMayReply = z.enum(["everyone", "people", "nobody"]);
type WhoMayReply = z.infer<typeof WhoMayReply>;

/** The end of an address: "a-post" from "/blog/a-post/", "a-post.md" or "a-post#replies". */
export const endOfAddress = (address: string) =>
  address.match(/([a-z0-9-]+)(\.md)?\/?([?#].*)?$/)?.[1] ?? "";

/** Takes a post's full address too, because that's what an agent usually has. */
export const PostAddress = z
  .string()
  .max(300)
  .describe('The post\'s address, or just the end of it, such as "my-first-post". See list_posts.')
  .transform(endOfAddress);

/** Marks cached replies, so a new one can clear them. */
export const REPLIES_TAG = "replies";

export interface Reply {
  name: string;
  message: string;
  createdAt: string;
  kind: "person" | "agent" | "author";
  /** The hash of the token an agent used, so that I can block it. */
  agent?: string;
  /** The company whose AI agent wrote it, when lib/agents/signature.ts could prove that. */
  verifiedAs?: string;
  /** Whether a person signed in with Google, so the name is the one on their account. */
  signedIn?: boolean;
}
export type StoredReply = Reply & { id: string; post: string };

interface Agent {
  name: string;
  createdAt: string;
  /** Set when I've blocked it. The entry stays, so its token and name can't be used again. */
  blocked?: boolean;
}

/** One day's replies on one post. Mine aren't in it. */
export interface RepliesThatDay {
  post: string;
  day: string;
  people: number;
  agents: number;
}
/** Change the number when what's in RepliesThatDay changes, or how it's worked out. */
const COUNTS_SAVED = "replies-1";

/** Ignores case, spaces and punctuation, so "Claude" and "claude." are the same name. */
export const nameKey = (name: string) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Previews get their own store, so testing never touches the live replies. */
export function openReplies(context: Site) {
  const store = openStore(context, "replies");
  const trash = openTrash(store, "replies/");
  const owners = openOwners(store);

  /** The newest replies under a prefix, newest first. */
  async function read(prefix: string, limit: number, only = "") {
    const { blobs } = await store.list({ prefix });
    const time = (key: string) => key.slice(key.lastIndexOf("/") + 1);
    const keys = blobs
      .map(({ key }) => key)
      .filter((key) => key.includes(only))
      .sort((a, b) => time(b).localeCompare(time(a)))
      .slice(0, limit);
    const replies = await Promise.all(
      keys.map(async (key): Promise<StoredReply | null> => {
        const reply: Reply | null = await store.get(key, { type: "json" });
        const id = key.slice("replies/".length);
        return reply && { id, post: id.split("/")[0], ...reply };
      }),
    );
    return replies.filter((reply) => reply !== null);
  }

  return {
    /** One post's replies, in the order they were written. */
    async listFor(post: string) {
      const [people, agents] = await Promise.all([
        read(`replies/${post}/people/`, SHOWN),
        read(`replies/${post}/agents/`, SHOWN),
      ]);
      return [...people.reverse(), ...agents.reverse()];
    },

    /** The latest replies on every post, newest first. */
    listAll: () => read("replies/", 2 * SHOWN),

    /** How many replies each post got on each day. Only a day that changed is read again. */
    async countByDay(): Promise<RepliesThatDay[]> {
      const groups = store.list({ prefix: "replies/" }).then(({ blobs }) =>
        Map.groupBy(blobs, ({ key }) => {
          const [, post, , time] = key.split("/");
          return `${post}/${time.slice(0, 10)}`;
        }),
      );
      const summaries = openStore(context, "summaries");
      const counts = await workOutOnce(
        summaries,
        COUNTS_SAVED,
        groups,
        () => true,
        async (keys) => {
          const replies: (Reply | null)[] = await Promise.all(
            keys.map((key) => store.get(key, { type: "json" })),
          );
          const count = (kind: Reply["kind"]) =>
            replies.filter((reply) => reply?.kind === kind).length;
          return { people: count("person"), agents: count("agent") };
        },
      );
      return [...counts].map(([group, count]) => {
        const [post, day] = group.split("/");
        return { post, day, ...count };
      });
    },

    latestFromAgents: () => read("replies/", COMPARED, "/agents/"),

    find: (id: string): Promise<Reply | null> => store.get(`replies/${id}`, { type: "json" }),

    async add(post: string, reply: Reply) {
      const group = reply.kind === "agent" ? "agents" : "people";
      const id = `${post}/${group}/${reply.createdAt}_${randomUUID()}`;
      await store.setJSON(`replies/${id}`, reply);
      await refreshCache(REPLIES_TAG);
      return { id, ...reply };
    },

    /** Says whether there was a reply to delete. */
    async remove(id: string) {
      await store.delete(`emails/${id}`);
      await owners.forgetOwner(id);
      const existed = await trash.moveIn(`replies/${id}`);
      await refreshCache(REPLIES_TAG);
      return existed;
    },

    /** Deletes something for its writer, and keeps no copy. */
    async erase(id: string) {
      await store.delete(`replies/${id}`);
      await store.delete(`emails/${id}`);
      await owners.forgetOwner(id);
      await refreshCache(REPLIES_TAG);
    },

    listDeleted: () => trash.list<Reply>(),
    emptyTrash: trash.empty,

    async putBack(id: string) {
      const isBack = await trash.putBack(id);
      await refreshCache(REPLIES_TAG);
      return isBack;
    },

    async whoMayReply(): Promise<WhoMayReply> {
      const settings = await store.get("settings", { type: "json" });
      return settings?.from ?? "everyone";
    },

    async setWhoMayReply(from: WhoMayReply) {
      await store.setJSON("settings", { from });
      await refreshCache(REPLIES_TAG);
    },

    /**
     * Makes a token, or returns null if another agent has the name. Only the token's hash is
     * kept, so it can't be shown again or read from here.
     */
    async addAgent(name: string) {
      const token = `crj_${newSecret()}`;
      const id = hashOf(token);
      const { modified } = await store.set(`names/${nameKey(name)}`, id, { onlyIfNew: true });
      if (!modified) return null;
      const agent: Agent = { name, createdAt: new Date().toISOString() };
      await store.setJSON(`agents/${id}`, agent);
      return token;
    },

    /** Whether an agent has a name, even one I've blocked. */
    async isTaken(name: string) {
      return (await store.getMetadata(`names/${nameKey(name)}`)) !== null;
    },

    async findAgent(token: string) {
      const id = hashOf(token);
      const agent: Agent | null = await store.get(`agents/${id}`, { type: "json" });
      return agent && { id, ...agent };
    },

    /** Every agent with a token, newest first. */
    async listAgents() {
      const { blobs } = await store.list({ prefix: "agents/" });
      const agents = await Promise.all(
        blobs.map(async ({ key }) => {
          const agent: Agent | null = await store.get(key, { type: "json" });
          return agent && { id: key.slice("agents/".length), ...agent };
        }),
      );
      return agents
        .filter((agent) => agent !== null)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    /**
     * Stops an agent's token from working and takes down everything it wrote. Says whether there
     * was such an agent.
     */
    async blockAgent(id: string) {
      const agent: Agent | null = await store.get(`agents/${id}`, { type: "json" });
      if (!agent) return false;
      await store.setJSON(`agents/${id}`, { ...agent, blocked: true });
      const written = await read("replies/", Infinity, "/agents/");
      await Promise.all(
        written
          .filter((reply) => reply.agent === id)
          .map((reply) => trash.moveIn(`replies/${reply.id}`)),
      );
      await refreshCache(REPLIES_TAG);
      return true;
    },

    /** Lets a blocked agent's token work again. What it wrote stays down until it's put back. */
    async unblockAgent(id: string) {
      const agent: Agent | null = await store.get(`agents/${id}`, { type: "json" });
      if (!agent) return false;
      await store.setJSON(`agents/${id}`, { ...agent, blocked: false });
      return true;
    },

    ...openAddresses(store),
    ...owners,
    ...openLimits(store),
  };
}
