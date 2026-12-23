/** The projects with their latest release and the post about each. */
import type { Context } from "@netlify/functions";
import { latestRelease } from "../../netlify/lib/releases.ts";
import { PROJECTS } from "../projects.ts";
import { listPosts } from "./posts.ts";
import { findPost, type Latest, type Project } from "./projects.ts";

export async function loadProjects(
  context: Context,
): Promise<{ project: Project; latest: Latest }[]> {
  const posts = await listPosts(context);
  return Promise.all(
    PROJECTS.map(async (project) => ({
      project,
      latest: {
        release: await latestRelease(project.repo, context),
        post: findPost(project, posts),
      },
    })),
  );
}

export const loadProject = async (context: Context, slug?: string) =>
  (await loadProjects(context)).find(({ project }) => project.slug === slug);
