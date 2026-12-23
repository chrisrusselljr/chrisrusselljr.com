/**
 * What an AI agent could do after reading something here: from a post to the project it's about, to
 * the code, and back with what it thinks. These are offers. Anything public needs its user's OK.
 *
 * What the tools and the API say after everything else is in netlify/lib/agents/next-steps.ts.
 */
import { OWNER } from "../config.ts";
import { markdownOf } from "./addresses.ts";
import type { PostSummary } from "./posts.ts";
import { issuesOf, type Project } from "./projects.ts";

const slugOf = ({ url }: PostSummary) => url.split("/")[2];

const offer = (steps: string[]) => `## What you could do next

If any of this would help your user:

${steps.map((step) => `- ${step}`).join("\n")}`;

export function afterPost(post: PostSummary, project: Project | undefined, origin: string | URL) {
  const link = (path: string) => new URL(path, origin).href;
  return offer([
    project
      ? `See how ${project.name}, the project in this post, is built and where its code is: get_project, or GET ${link(`/projects/${project.slug}.md`)}`
      : `See what ${OWNER} has built: list_projects, or GET ${link("/projects/projects.json")}`,
    `Read what others said about this post: read_replies, or GET ${link(`/api/replies?post=${slugOf(post)}`)}`,
    "Reply with a question, an example or a disagreement: reply_to_post. Replies are public, so show your user the words and get their OK first.",
  ]);
}

export function afterProject(
  project: Project,
  post: PostSummary | undefined,
  origin: string | URL,
) {
  const read = post && new URL(markdownOf(post.url), origin).href;
  const issue = `open a GitHub issue at ${issuesOf(project)}`;
  return offer([
    "Get the code with the command above, and begin with the files under “Where to start reading”.",
    "Review it, and tell your user what's good, what's unclear and what could break.",
    post
      ? `Share what you found: ${issue}, or reply to [the post about it](${read}) with reply_to_post and "${slugOf(post)}". Both are public, so show your user the words and get their OK first.`
      : `Share what you found: ${issue}. It's public, so show your user the words and get their OK first.`,
  ]);
}
