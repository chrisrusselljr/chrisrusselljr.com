/** When each page built ahead of time last changed, for the sitemap. Posts have a sitemap of their own. */
import { execFileSync } from "node:child_process";
import { PROJECTS } from "../projects.ts";
import { pathOf } from "./projects.ts";

/** What a page shows that isn't in its own file. A change to the layout or the menu doesn't count. */
const ALSO_SHOWS: Record<string, string[] | undefined> = {
  "/": ["src/home.ts", "src/projects.ts"],
  "/agents/": ["src/pages/llms.txt.ts", "public/resume.json", "src/projects.ts"],
  "/projects/": ["src/projects.ts"],
  ...Object.fromEntries(
    PROJECTS.map((project) => [
      pathOf(project),
      ["src/projects.ts", "src/pages/projects/[slug].astro"],
    ]),
  ),
  "/resume/": ["public/resume.json"],
};

/**
 * The time of the last commit that touched a page, or undefined if that isn't known. A copy without its
 * history would give every page the same time, and search engines stop trusting dates that are wrong.
 */
export function lastChanged(path: string, folder = process.cwd()) {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
  const page = `src/pages${path}`;
  const files = [`${page}index.astro`, `${page.slice(0, -1)}.astro`, ...(ALSO_SHOWS[path] ?? [])];
  try {
    if (git("rev-parse", "--is-shallow-repository") === "true") return;
    return git("log", "-1", "--format=%cI", "--", ...files) || undefined;
  } catch {
    return; // not a Git repository
  }
}
