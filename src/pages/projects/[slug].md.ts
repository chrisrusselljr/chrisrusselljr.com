/** A project as plain Markdown, for AI agents and anyone else who'd rather not read HTML. */
import type { APIContext } from "astro";
import { SITE } from "../../config";
import { loadProject } from "../../lib/load-projects";
import { cachePage } from "../../lib/posts";
import { asMarkdown, pathOf } from "../../lib/projects";

export const prerender = false;

export async function GET({ params, url: { origin }, locals }: APIContext) {
  const found = await loadProject(locals.netlify.context, params.slug);
  if (!found) return new Response("There's no such project.\n", { status: 404 });

  const response = new Response(asMarkdown(found.project, found.latest, origin), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      // Search engines should list the page itself, not this copy.
      Link: `<${new URL(pathOf(found.project), SITE)}>; rel="canonical"`,
    },
  });
  cachePage(response.headers);
  return response;
}
