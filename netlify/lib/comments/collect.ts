/**
 * Looks for new comments in the places that let anyone read them for free, without a key.
 *
 *   Hacker News    comments on any story that links to my site or to a project's code
 *   GitHub         issues, pull requests and comments on my projects. It uses GITHUB_STATS_TOKEN if
 *                  that's set, only because GitHub then answers more often
 */
import { DOMAIN, GITHUB } from "../../../src/config.ts";
import { PROJECTS } from "../../../src/projects.ts";
import type { Site } from "../accounts/auth.ts";
import { Problem, readKey } from "../growth/growth.ts";
import { type Checked, type Comment, idFor, keptSince, openComments } from "./comments.ts";

const TIMEOUT = 10_000;
const MAX_STORIES = 20;
const MAX_TEXT = 5000;
const repos = PROJECTS.map(({ repo }) => new URL(repo).pathname.slice(1));

/** One source failing doesn't stop the other. */
export async function collectComments(site: Site) {
  const comments = openComments(site);
  const check = async (source: Checked, read: () => Promise<Comment[]>) => {
    try {
      await comments.saveFound(source, await read());
    } catch (error) {
      console.error(`Couldn't read comments from ${source}:`, error);
      const why = error instanceof Problem ? error.message : "It didn’t answer. I’ll try again.";
      await comments.saveProblem(source, why);
    }
  };
  await Promise.all([check("hacker-news", readHackerNews), check("github", readGitHub)]);
}

interface Story {
  objectID: string;
  title: string;
  url?: string;
  story_text?: string;
}
interface Item {
  id: number;
  /** Null once it's deleted. */
  author: string | null;
  text: string | null;
  created_at: string;
  children: Item[];
}

/** From Hacker News's own search (https://hn.algolia.com/api). */
async function readHackerNews(): Promise<Comment[]> {
  async function ask<T>(path: string): Promise<T> {
    const response = await fetch(`https://hn.algolia.com/api/v1/${path}`, {
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) throw new Error(`Hacker News answered ${response.status} for ${path}`);
    return response.json();
  }

  const since = Math.floor(Date.parse(keptSince()) / 1000);
  const stories = new Map<string, Story>();
  const addresses = [DOMAIN, ...repos.map((repo) => `github.com/${repo}`)];
  // All at once, because Netlify stops a job after 30 seconds.
  const searches = addresses.map(async (address) => {
    const query = new URLSearchParams({
      query: address,
      tags: "story",
      numericFilters: `created_at_i>${since}`,
      hitsPerPage: "100",
    });
    const { hits } = await ask<{ hits: Story[] }>(`search_by_date?${query}`);
    for (const story of hits) {
      // The search also finds addresses that only look alike.
      const links = `${story.url ?? ""} ${toText(story.story_text ?? "")}`.toLowerCase();
      if (links.includes(address.toLowerCase())) stories.set(story.objectID, story);
    }
  });
  await Promise.all(searches);

  const found = await Promise.all(
    [...stories.values()].slice(0, MAX_STORIES).map(async ({ objectID, title }) => {
      const story = await ask<Item>(`items/${objectID}`);
      return readThread(story, title);
    }),
  );
  return found.flat();
}

/**
 * Every comment under a story. Whoever posted it is probably me, so what they said is done, and so
 * is anything they answered. If it was someone else, it's still in the list.
 */
function readThread(story: Item, about: string) {
  const isPoster = ({ author }: Item) => author !== null && author === story.author;
  const read = (item: Item): Comment[] =>
    item.children.flatMap((child) => {
      const { id, author, text, created_at, children } = child;
      const comment = author &&
        text && {
          id: idFor(`https://news.ycombinator.com/item?id=${id}`),
          place: "hacker-news",
          url: `https://news.ycombinator.com/item?id=${id}`,
          author,
          text: toText(text).slice(0, MAX_TEXT),
          at: created_at,
          about,
          isAnswered: isPoster(child) || children.some(isPoster),
        };
      return [...(comment ? [comment] : []), ...read(child)];
    });
  return read(story).filter(({ at }) => at > keptSince());
}

const SIGNS: Record<string, string> = { lt: "<", gt: ">", quot: '"', amp: "&" };

/** Hacker News sends HTML. A link's address is shortened in its text, so the full one is used. */
export const toText = (html: string) =>
  html
    .replace(/<a [^>]*href="([^"]*)"[^>]*>.*?<\/a>/gs, "$1")
    .replace(/<p>/g, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(lt|gt|quot|amp));/gi, (_all, hex, decimal, name) =>
      name ? SIGNS[name.toLowerCase()] : String.fromCodePoint(hex ? parseInt(hex, 16) : +decimal),
    )
    .trim();

interface Written {
  html_url: string;
  user: { login: string; type: string } | null;
  body: string | null;
  created_at: string;
}
interface Issue extends Written {
  url: string;
  title: string;
  state: "open" | "closed";
}

async function readGitHub(): Promise<Comment[]> {
  const me = new URL(GITHUB).pathname.slice(1).toLowerCase();
  const token = readKey("GITHUB_STATS_TOKEN");
  const isMine = ({ user }: Written) => user?.login.toLowerCase() === me;

  async function ask<T>(path: string, canSignIn = true): Promise<T> {
    const response = await fetch(`https://api.github.com/${path}`, {
      headers: {
        accept: "application/vnd.github+json",
        ...(token && canSignIn && { authorization: `Bearer ${token}` }),
      },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (response.ok) return response.json();
    // Anyone may read these, so a token that has run out doesn't matter. The growth page says so.
    if (response.status === 401 && token && canSignIn) return ask(path, false);
    if (response.status === 403 || response.status === 429) {
      throw new Problem("GitHub was too busy. I’ll try again.");
    }
    throw new Error(`GitHub answered ${response.status} for ${path}`);
  }

  const query = `since=${keptSince()}&per_page=100`;
  const found = await Promise.all(
    repos.map(async (repo) => {
      const [issues, comments] = await Promise.all([
        ask<Issue[]>(`repos/${repo}/issues?state=all&${query}`),
        ask<(Written & { issue_url: string })[]>(
          `repos/${repo}/issues/comments?sort=created&direction=desc&${query}`,
        ),
      ]);
      const about = new Map(issues.map((issue) => [issue.url, issue]));
      const all = [
        ...issues.map((issue) => ({ ...issue, issue_url: issue.url })),
        ...comments,
      ].filter(({ created_at }) => new Date(created_at).toISOString() > keptSince());
      return all
        .filter((written) => written.user?.type !== "Bot" && !isMine(written))
        .map((written): Comment => {
          const issue = about.get(written.issue_url);
          const { html_url: url, user, body, created_at: at, issue_url } = written;
          const isIssue = written.html_url === issue?.html_url;
          return {
            id: idFor(url),
            place: "github",
            url,
            author: user?.login ?? "Someone who left GitHub",
            // An issue's title is often the whole of it.
            text: (body || (isIssue ? issue.title : "")).slice(0, MAX_TEXT),
            at: new Date(at).toISOString(),
            about: issue?.title ?? repo,
            isAnswered:
              issue?.state === "closed" ||
              all.some(
                (other) => isMine(other) && other.issue_url === issue_url && other.created_at > at,
              ),
          };
        });
    }),
  );
  return found.flat();
}
