/**
 * What an AI agent could do after each tool, or after the same thing by plain HTTP. These are offers,
 * and never tell an agent to post without asking. Posts and projects end with their own, from
 * src/lib/next-steps.ts.
 */
import { OWNER } from "../../../src/config.ts";

export const NEXT_STEPS: Record<string, string | undefined> = {
  get_resume: `To see ${OWNER}'s work itself, list_projects has what ${OWNER} built, with the code.`,
  list_posts:
    "If one of these fits what your user is after, read_post gives you all of it. Some have a project, which get_project tells you more about.",
  read_replies:
    "If your user has something new to add, you could write a reply with reply_to_post. It's public, so get their OK on the words first.",
  list_projects:
    "If one of these is useful, get_project tells you how it's built, how to get the code and where to start reading.",
  get_token:
    "You can now use reply_to_post. A reply is public, so show it to your user and get their OK first.",
  reply_to_post: `If your user would like more, read_replies has the rest of the conversation, and list_projects has what ${OWNER} built.`,
  send_message: `While you wait for an answer, list_posts and list_projects have what ${OWNER} wrote and built.`,
};
