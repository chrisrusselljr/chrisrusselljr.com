/**
 * Reads from GitHub. Most of it is public, so a GITHUB_STATS_TOKEN that's wrong or has run out is noted
 * and then left out.
 */
import { Fixable } from "./fixable.ts";
import { readKey } from "./keys.ts";

const TIMEOUT = 10_000;

export function openGitHub() {
  let token: string | undefined;
  let problem: string | undefined;
  try {
    token = readKey("GITHUB_STATS_TOKEN");
  } catch (error) {
    problem = (error as Fixable).message;
  }

  async function ask<T>(path: string, accept = "application/vnd.github+json"): Promise<T> {
    const used = token;
    const response = await fetch(`https://api.github.com/${path}`, {
      headers: { accept, ...(used && { authorization: `Bearer ${used}` }) },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (response.ok) return response.json();
    if (response.status === 401 && used) {
      problem = "GitHub didn’t accept GITHUB_STATS_TOKEN. It may have expired.";
      token = undefined;
      return ask(path, accept);
    }
    // Without a token, everyone on the same Netlify address shares 60 requests an hour.
    if (response.status === 403 || response.status === 429) {
      throw new Fixable("GitHub was too busy, or the token can’t read that. I’ll try again.");
    }
    throw new Error(`GitHub answered ${response.status} for ${path}`);
  }

  return {
    ask,
    hasToken: () => token !== undefined,
    /** What's wrong with the token, if anything is. */
    tokenProblem: () => problem,
  };
}
