/** Where a page's text is for AI agents: /blog/a-post/ is also at /blog/a-post.md. */
export const markdownOf = (path: string) => path.replace(/\/$/, ".md");
