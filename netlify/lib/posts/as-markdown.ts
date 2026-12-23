/** Answers with the Markdown version of a page, or carries on to the page if there isn't one. */
export async function asMarkdown(request: Request) {
  const { pathname } = new URL(request.url);
  const post = pathname.match(/^\/blog\/([a-z0-9-]+)\/?$/)?.[1];
  const path = pathname === "/" ? "/llms.txt" : post && `/blog/${post}.md`;
  if (!path) return;

  // A post that has moved is left to the page, which sends the agent to the new address.
  const page = await fetch(new URL(path, request.url), { redirect: "manual" });
  if (!page.ok) return;
  return new Response(page.body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      // Search engines should list the page itself, not this copy.
      Link: `<${new URL(post ? `/blog/${post}/` : "/", request.url)}>; rel="canonical"`,
      Vary: "Accept",
    },
  });
}
