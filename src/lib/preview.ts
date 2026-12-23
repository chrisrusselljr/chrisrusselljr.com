/** Opens a draft for the pages that preview it, if whoever is asking may read it. */
import type { APIContext } from "astro";
import { mayRead, openConnections } from "../../netlify/lib/accounts/connections.ts";
import { openStudio, type Post } from "../../netlify/lib/posts/posts.ts";

type Preview =
  | { post: Post; /** The pass it was opened with, for what the page loads. */ pass: string | null }
  | { post: null; goTo: string };

export async function openPreview({
  request,
  url,
  params,
  locals,
}: Pick<APIContext, "request" | "url" | "params" | "locals">): Promise<Preview> {
  const { context } = locals.netlify;
  const id = params.id!;
  const given = url.searchParams.get("pass");
  const isGiven = (await openConnections(context).checkPass("preview", given))?.post === id;
  if (!isGiven && !(await mayRead(request, context))) {
    return { post: null, goTo: `/studio/?next=${encodeURIComponent(url.pathname)}` };
  }
  const found = await openStudio(context, "")
    .get(id)
    .catch(() => null);
  if (!found) return { post: null, goTo: "/studio/" }; // deleted, or a mistyped address
  return { post: found.post, pass: isGiven ? given : null };
}
