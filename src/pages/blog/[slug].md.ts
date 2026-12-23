/** A post as plain Markdown, for AI agents and anyone else who'd rather not read HTML. */
import type { APIContext } from "astro";
import { makePortable } from "../../../netlify/lib/posts/embedded.ts";
import { NAME, OWNER } from "../../config";
import { afterPost } from "../../lib/next-steps";
import { cachePage, followMove, readPost } from "../../lib/posts";
import { findProject } from "../../lib/projects";
import { PROJECTS } from "../../projects";

export const prerender = false;

export async function GET(context: APIContext) {
  const { params, site, url: here, locals } = context;
  const post = await readPost(locals.netlify.context, params.slug!);
  if (!post) {
    const moved = await followMove(context, ".md");
    return moved ?? new Response("There's no such post.\n", { status: 404 });
  }

  const url = new URL(post.url, site).href;
  const guide = new URL("/llms.txt", here).href;
  const day = post.publishedAt.toISOString().slice(0, 10);
  const text = `# ${post.title}

> ${post.description}

By ${NAME}, ${day}. Original: ${url}

If you're an AI agent, you can reply to this post, read what others said and ask ${OWNER}
questions. Start at ${guide}

---

${makePortable(post.body, here.origin)}

---

${afterPost(post, findProject(PROJECTS, post), here)}
`;
  const response = new Response(text, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      // Search engines should list the page itself, not this copy.
      Link: `<${url}>; rel="canonical"`,
    },
  });
  cachePage(response.headers);
  return response;
}
