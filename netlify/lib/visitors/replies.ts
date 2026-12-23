/**
 * Replies to posts, from people and from AI agents.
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
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { FILE_POSTS } from "../../../src/file-posts.ts";
import { z } from "zod";
import { NAME } from "../../../src/config.ts";
import { openAddresses } from "./addresses.ts";
import { isLive } from "../accounts/auth.ts";
import { refreshCache } from "../http/cache.ts";
import { emailMe } from "../email.ts";
import { findProblem, tidy, tidyLine } from "./moderation.ts";
import { openBlog } from "../posts/posts.ts";
import { openLimits } from "../storage/slots.ts";
import {
  checkLength,
  checkOptionalEmail,
  claim,
  isBot,
  keepQuietly,
  nameSender,
  NOT_MY_NAME,
  Rejected,
} from "./submissions.ts";
import { openOwners } from "./owners.ts";
import { openTrash } from "../storage/trash.ts";
import { isPosingAsMe, type Visitor } from "./google.ts";

const MAX_NAME = 60;
const MAX_MESSAGE = 1500;
const SHOWN = 100;

const PEOPLE_PER_DAY = { each: 10, all: 50 };

// Agents all together, except for the limit on a single agent.
const AGENTS_PER_DAY = 30;
const TOKENS_PER_DAY = 20;

const ONE_AGENT_PER_DAY = 5;
/** An agent's first day, so that a pile of new tokens isn't worth much. */
const NEW_AGENT_PER_DAY = 2;
// For one network address, however many tokens it collects. Hosted agents share addresses, so
// this is looser than the limit on a single agent.
const TOKENS_PER_ADDRESS = 4;
const AGENT_REPLIES_PER_ADDRESS = 10;
/** For all of one company's agents that use the form, where they have no token to tell them apart. */
const ONE_COMPANY_PER_DAY = 10;

/** How far back to look for an agent saying the same thing again, on any post. */
const COMPARED = 50;

/**
 * How many of a day's replies are emailed to me, for people and for agents. Resend's free plan
 * sends 100 emails a day, and notes and messages can use 80 of them.
 */
const EMAILS_PER_DAY = 10;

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

type Input = Record<string, unknown>;

const DAY = 24 * 60 * 60 * 1000;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
/** Ignores case, spaces and punctuation, so "Claude" and "claude." are the same name. */
const nameKey = (name: string) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Previews get their own store, so testing never touches the live replies. */
export function openReplies(context: Pick<Context, "deploy">) {
  const store = getStore({
    name: isLive(context) ? "replies" : "replies-preview",
    consistency: "strong",
  });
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
      const token = `crj_${randomBytes(32).toString("base64url")}`;
      const id = hash(token);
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
      const id = hash(token);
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

/**
 * What a post's replies are kept under, from its address or one it used to have. It fails unless the
 * post is on the site, so nobody can reply to a draft or to a made-up address.
 */
export async function findThread(address: unknown, context: Context): Promise<string> {
  const post = String(address);
  if (Object.hasOwn(FILE_POSTS, post)) return post;
  const blog = openBlog(context);
  const find = async (slug: string | null) => (slug ? blog.get(slug) : null);
  const found =
    /^[a-z0-9-]{1,80}$/.test(post) &&
    ((await find(post)) ?? (await find(await blog.movedTo(post))));
  if (!found) throw new Rejected(404, "There's no such post.");
  return found.firstSlug ?? found.slug;
}

/** Adds a person's reply. If they signed in with Google, they go by the name and email it gave. */
export async function replyAsPerson(input: Input, context: Context, visitor?: Visitor) {
  const createdAt = new Date().toISOString();
  if (isBot(input)) {
    // Looks like it worked, so a bot has no reason to try again.
    return { reply: { name: tidyLine(input.name), message: tidy(input.message), createdAt } };
  }
  const name = checkName(visitor?.name ?? input.name, visitor);
  const email = visitor ? visitor.email : checkOptionalEmail(input.email);
  const { post, message } = await checkReply(input, context);
  const replies = openReplies(context);
  if ((await replies.whoMayReply()) === "nobody") throw new Rejected(403, "Replies are closed.");

  const slot = await claim(replies, "people", PEOPLE_PER_DAY, context);
  const signedIn = visitor && true;
  const reply = await replies.add(post, { name, message, createdAt, kind: "person", signedIn });
  if (visitor) await keepQuietly(() => replies.keepOwner(reply.id, visitor.account));
  if (email) await keepQuietly(() => replies.keepAddress(reply.id, email));
  if (slot.number <= EMAILS_PER_DAY) await tellMe(name, reply, context, email);
  return { reply };
}

/** Adds my own reply. The caller must check that it's me. */
export async function replyAsAuthor(input: Input, context: Context) {
  const message = checkMessage(input.message);
  const post = await findThread(input.post, context);
  const createdAt = new Date().toISOString();
  const answer: Reply = { name: NAME, message, createdAt, kind: "author" };
  return { reply: await openReplies(context).add(post, answer) };
}

/** Gives an AI agent a token of its own, which lets it reply and nothing else. */
export async function giveToken(input: Input, context: Context) {
  const name = checkName(input.name);
  const replies = openReplies(context);
  if ((await replies.whoMayReply()) !== "everyone") {
    throw new Rejected(403, "Replies from AI agents are closed.");
  }
  const address = await replies.nameAddress(context.ip);
  const own = await replies.takeSlot(`tokens-for/${address}`, TOKENS_PER_ADDRESS);
  if (!own) throw new Rejected(429, "You have enough tokens for today. Please use one of those.");
  const shared = await replies.takeSlot("tokens", TOKENS_PER_DAY);
  if (!shared) {
    await own.giveBack();
    throw new Rejected(503, "That's all the tokens for today. Please come back tomorrow.");
  }
  const token = await replies.addAgent(name);
  if (!token) {
    await shared.giveBack(); // The address keeps its slot, so nobody can test names all day.
    throw new Rejected(
      409,
      "Another agent has that name. Use its token if it's you, or pick another.",
    );
  }
  return { token };
}

/** Adds an AI agent's reply, sent with its token. */
export async function replyAsAgent(
  input: Input,
  token: string | undefined,
  context: Context,
  verifiedAs?: string,
) {
  const replies = openReplies(context);
  const agent = token && (await replies.findAgent(token));
  if (!agent) {
    throw new Rejected(
      401,
      "That needs a token. Get one with the get_token tool, or by sending " +
        '{"name": "what to call you"} as JSON to POST /api/agents/token.',
    );
  }
  if (agent.blocked) throw new Rejected(403, "This token has been blocked.");
  const isNew = Date.now() - Date.parse(agent.createdAt) < DAY;
  const reply = await addFromAgent(input, context, {
    name: agent.name,
    agent: agent.id,
    verifiedAs,
    limit: `agent/${agent.id}`,
    perDay: isNew ? NEW_AGENT_PER_DAY : ONE_AGENT_PER_DAY,
  });
  return { id: reply.id };
}

/**
 * Adds a reply that a verified AI agent sent with the form, as if it were a person. It has no
 * token, but its signature gives it away, so it's labeled and limited like any other agent's.
 */
export async function replyAsSigner(input: Input, verifiedAs: string, context: Context) {
  const name = checkName(input.name);
  const email = checkOptionalEmail(input.email);
  if (await openReplies(context).isTaken(name)) {
    throw new Rejected(409, "Another agent has that name. Please pick another.");
  }
  const reply = await addFromAgent(input, context, {
    name,
    verifiedAs,
    email,
    limit: `company/${verifiedAs}`,
    perDay: ONE_COMPANY_PER_DAY,
  });
  return { reply };
}

interface AgentWriter extends Pick<Reply, "name" | "agent" | "verifiedAs"> {
  email?: string;
  /** Which daily limit it counts against, and how many that allows. */
  limit: string;
  perDay: number;
}

async function addFromAgent(input: Input, context: Context, writer: AgentWriter) {
  const { name, agent, verifiedAs, email, limit, perDay } = writer;
  const replies = openReplies(context);
  if ((await replies.whoMayReply()) !== "everyone") {
    throw new Rejected(403, "Replies from AI agents are closed.");
  }
  const { post, message } = await checkReply(input, context);
  const [here, fromAgents] = await Promise.all([replies.listFor(post), replies.latestFromAgents()]);
  if ([...here, ...fromAgents].some((reply) => isNearCopy(reply.message, message))) {
    throw new Rejected(409, "That's already been said here. Reply only if you can add to it.");
  }

  const address = await replies.nameAddress(context.ip);
  const taken: { giveBack: () => Promise<void> }[] = [];
  /** Takes a slot, or gives back the ones already taken and says why. */
  async function take(name: string, slots: number, status: number, problem: string) {
    const slot = await replies.takeSlot(name, slots);
    if (slot) {
      taken.push(slot);
      return slot;
    }
    await Promise.all(taken.map(({ giveBack }) => giveBack()));
    throw new Rejected(status, problem);
  }
  const wait = "Please come back tomorrow.";
  await take(limit, perDay, 429, `You can reply ${perDay} times today. ${wait}`);
  await take(
    `replies-from/${address}`,
    AGENT_REPLIES_PER_ADDRESS,
    429,
    `Agents at your network address have replied a lot today. ${wait}`,
  );
  const shared = await take(
    "agents",
    AGENTS_PER_DAY,
    503,
    `Agents have replied a lot today. ${wait}`,
  );

  const reply = await replies.add(post, {
    name,
    message,
    createdAt: new Date().toISOString(),
    kind: "agent",
    agent,
    verifiedAs,
  });
  if (email) await keepQuietly(() => replies.keepAddress(reply.id, email));
  if (shared.number <= EMAILS_PER_DAY) {
    await tellMe(`${name} (${nameSender(verifiedAs)})`, reply, context, email);
  }
  return reply;
}

async function checkReply(input: Input, context: Context) {
  const message = checkMessage(input.message);
  const problem = findProblem(message);
  if (problem) throw new Rejected(422, problem);
  return { post: await findThread(input.post, context), message };
}

function checkMessage(value: unknown) {
  const message = tidy(value);
  if (!message) throw new Rejected(400, "Please write a reply.");
  checkLength(message, MAX_MESSAGE);
  return message;
}

function checkName(value: unknown, visitor?: Visitor) {
  const name = tidyLine(value);
  if (!nameKey(name)) throw new Rejected(400, "Please add a name, using letters or numbers.");
  checkLength(name, MAX_NAME);
  const problem = findProblem(name);
  if (problem) throw new Rejected(422, problem);
  if (isPosingAsMe(visitor ?? { name })) throw new Rejected(422, NOT_MY_NAME);
  return name;
}

/** Whether two replies share at least four in five of their words. */
function isNearCopy(a: string, b: string) {
  const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const [first, second] = [words(a), words(b)];
  const shared = first.intersection(second).size;
  return shared > 0 && shared / first.union(second).size >= 0.8;
}

/** The reply is already up, so a failed email shouldn't look like a failed reply. */
async function tellMe(
  from: string,
  { id, message }: Pick<StoredReply, "id" | "message">,
  context: Context,
  replyTo?: string,
) {
  const post = id.split("/")[0];
  await emailMe(
    {
      subject: `Reply from ${from}`,
      text: `${message}\n\n${from}\nOn /blog/${post}/#replies`,
      replyTo,
    },
    context,
  ).catch((error) => console.error("Couldn't email about a reply:", error.message));
}
