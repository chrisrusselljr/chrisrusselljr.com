/** Answers with the Markdown version of a page, or carries on to the page if there isn't one. */
export async function asMarkdown(request: Request) {
  const { pathname } = new URL(request.url);
  const page = pathname.match(/^\/(?:blog|projects)\/[a-z0-9-]+(?=\/?$)/)?.[0];
  const path = pathname === "/" ? "/llms.txt" : page && `${page}.md`;
  if (!path) return;

  // A post that has moved is left to the page, which sends the agent to the new address.
  const copy = await fetch(new URL(path, request.url), { redirect: "manual" });
  if (!copy.ok) return;
  return new Response(copy.body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      // Search engines should list the page itself, not this copy.
      Link: `<${new URL(page ? `${page}/` : "/", request.url)}>; rel="canonical"`,
      Vary: "Accept",
    },
  });
}
