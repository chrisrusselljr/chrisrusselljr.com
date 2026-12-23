/** Every project, for AI agents and other programs. */
import type { APIContext } from "astro";
import { loadProjects } from "../../lib/load-projects";
import { cachePage } from "../../lib/posts";
import { asJson } from "../../lib/projects";

export const prerender = false;

export async function GET({ url: { origin }, locals }: APIContext) {
  const projects = await loadProjects(locals.netlify.context);
  const response = Response.json(
    projects.map(({ project, latest }) => asJson(project, latest, origin)),
    { headers: { "Access-Control-Allow-Origin": "*" } },
  );
  cachePage(response.headers);
  return response;
}
