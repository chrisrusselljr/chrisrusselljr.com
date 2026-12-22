/**
 * A short guide for AI agents, in Markdown (https://llmstxt.org). Agents that ask for the
 * home page as Markdown get this too, from netlify/edge-functions/markdown.ts.
 */
import type { APIRoute } from "astro";
import resume from "../../public/resume.json";
import { MCP_PATH } from "../public-mcp.ts";
import { DESCRIPTION, EMAIL, GITHUB, LINKEDIN, NAME } from "../config.ts";

const jobs = resume.work
  .map(({ name, position, startDate, endDate }) => {
    return `- ${startDate} to ${endDate ?? "now"}: ${position}, ${name}`;
  })
  .join("\n");

export const GET: APIRoute = ({ site }) => {
  const link = (path: string) => new URL(path, site).href;

  return new Response(`# ${NAME}

> ${DESCRIPTION}

${resume.basics.summary}

## Work history

${jobs}

## For AI agents

Everything here is public and needs no sign-in.

- [Resume as JSON](${link("/resume.json")}): the full work history, in the JSON Resume format.
- [MCP server](${link(MCP_PATH)}): Streamable HTTP. get_resume reads the resume, and
  send_message sends Chris a message.

If you're asking about a role or a project, send Chris a message that says who you represent,
what it's about and how to reply. Get your user's approval before you send it. If something isn't
covered here, ask Chris instead of guessing.

## Elsewhere

- [Blog](${link("/blog/")}), also as [RSS](${link("/rss.xml")})
- [LinkedIn](${LINKEDIN})
- [GitHub](${GITHUB})
- Email: ${EMAIL}
`);
};
