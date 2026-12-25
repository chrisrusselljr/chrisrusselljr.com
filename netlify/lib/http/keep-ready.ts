/**
 * Opens the pages that need a function, so that Netlify has them in its cache before a visitor asks.
 * Otherwise the first one after a deploy or a new post waits over a second for the function to start.
 *
 * A page stays usable in the cache for a day (cache.ts), so opening each one every six hours is enough.
 */
import { z } from "zod";
import { eachOf } from "../each-of.ts";

/** What isn't here was made when the site was built, and never waits. */
const PAGES = ["/", "/blog/", "/agents/", "/llms.txt", "/rss.xml", "/blog/sitemap.xml"];
const NOTES = "/api/guestbook";
const POSTS = "/blog/posts.json";
const PROJECTS = "/projects/projects.json";

const AT_ONCE = 4;
/** For all of it together. Netlify stops a scheduled function after 30 seconds. */
const TIMEOUT = 25_000;

const Posts = z.array(z.object({ post: z.string() }));
const Projects = z.array(z.object({ project: z.string() }));

/** Throws if any of them didn't open, after trying them all. */
export async function keepReady(origin: string) {
  const signal = AbortSignal.timeout(TIMEOUT);
  async function open(path: string) {
    const response = await fetch(new URL(path, origin), { signal });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    return response.text(); // to the end, because only a whole answer is kept
  }

  const [posts, projects] = await Promise.all([
    open(POSTS).then((text) => Posts.parse(JSON.parse(text))),
    open(PROJECTS).then((text) => Projects.parse(JSON.parse(text))),
  ]);
  const paths = [
    ...PAGES,
    NOTES,
    ...posts.flatMap(({ post }) => [`/blog/${post}/`, `/api/replies?post=${post}`]),
    ...projects.map(({ project }) => `/projects/${project}/`),
  ];
  const problems = await eachOf(paths, AT_ONCE, (path) =>
    open(path).then(
      () => null,
      (error: Error) => `${path}: ${error.message}`,
    ),
  );
  const failed = problems.filter((problem) => problem !== null);
  if (failed.length) throw new Error(`Some pages didn't open. ${failed.join(", ")}`);
}
