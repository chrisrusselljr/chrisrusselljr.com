/**
 * The latest release of each project, from GitHub.
 *
 *   <owner>/<repository>    { checkedAt, release }, in the "releases" store
 *
 * GitHub answers 60 times an hour for everyone on the same Netlify address, so it's asked at most once
 * an hour for each project, and what it said last is used whenever it doesn't answer.
 */
import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { isLive } from "./accounts/auth.ts";

const HOUR = 60 * 60 * 1000;
const TIMEOUT = 3000;

export interface Release {
  version: string;
  publishedAt: string;
  url: string;
  files: { name: string; url: string; bytes: number }[];
}

interface Kept {
  checkedAt: number;
  /** Missing if GitHub has never given one. */
  release?: Release;
}

/** Undefined if there's no release yet, or GitHub has never answered. It never fails. */
export async function latestRelease(repo: string, context: Pick<Context, "deploy">) {
  const name = new URL(repo).pathname.slice(1);
  let release: Release | undefined;
  try {
    const store = getStore(isLive(context) ? "releases" : "releases-preview");
    const kept: Kept | null = await store.get(name, { type: "json" });
    release = kept?.release;
    if (kept && Date.now() - kept.checkedAt < HOUR) return release;
    try {
      release = await askGitHub(name);
    } catch (error) {
      warn(name, error);
    }
    // Also when it failed, so that a page never waits for GitHub more than once an hour.
    await store.setJSON(name, { checkedAt: Date.now(), release } satisfies Kept);
  } catch (error) {
    warn(name, error);
  }
  return release;
}

const warn = (name: string, error: unknown) =>
  console.warn(`Couldn't check the latest release of ${name}:`, (error as Error).message);

async function askGitHub(name: string): Promise<Release> {
  const response = await fetch(`https://api.github.com/repos/${name}/releases/latest`, {
    headers: { accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const { tag_name, published_at, html_url, assets } = await response.json();
  return {
    version: tag_name.replace(/^v(?=\d)/, ""),
    publishedAt: published_at,
    url: html_url,
    files: assets.map((asset: { name: string; browser_download_url: string; size: number }) => ({
      name: asset.name,
      url: asset.browser_download_url,
      bytes: asset.size,
    })),
  };
}
