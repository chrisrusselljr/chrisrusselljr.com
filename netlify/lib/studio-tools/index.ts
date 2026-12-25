/**
 * What Claude or another app can do on the site for someone: write posts, look after the guestbook
 * and replies, and read the visitor numbers. With every right, it can do all that I can in the studio
 * except three things. No tool changes accounts, so an app can't give itself or anyone else more access.
 * No tool approves a post, so an app can't publish what I haven't seen. And none shows people's email
 * addresses or what each reader did, because I promised those to nobody but me. Anything that Netlify's own
 * connector already does is left out too.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Context } from "@netlify/functions";
import { DOMAIN, OWNER } from "../../../src/config.ts";
import type { Caller } from "../accounts/connections.ts";
import { addDeletedTools } from "./deleted.ts";
import { openDesk } from "./desk.ts";
import { addPublishingTools, addReadingTools, addWritingTools } from "./drafts.ts";
import { addCommentTools } from "./comments.ts";
import { addLaunchTools } from "./launches.ts";
import { addGrowthTools, addStatsTools } from "./numbers.ts";
import { addImageTools, addLookingTools } from "./pictures.ts";
import { addSecurityTools } from "./security.ts";
import { addModerationTools, addVisitorTools } from "./visitors.ts";
import { addVisitTools } from "./visits.ts";

export function buildServer(context: Context, origin: string, caller: Caller) {
  const desk = openDesk(context, origin, caller);
  const { name, can, isMine } = desk;
  const server = new McpServer(
    { name: DOMAIN, version: "1.0.0" },
    {
      instructions:
        `Writes posts, looks after the guestbook and reads visitor numbers on ${OWNER}'s site. ` +
        `You're working for ${name}. Drafts are private, so save an early one without asking: ` +
        `${name} would rather react to a draft than to a plan. Then give ${name} its editUrl, ` +
        "which opens the draft beside a live preview. If it's open there, your saves appear as " +
        `they happen. Use note to say what to check. Read a post again before each edit, because ` +
        `${name} may have changed it, and keep ${name}'s wording where ${name} has edited. Posts ` +
        `go out under ${OWNER}'s name, so write in ${OWNER}'s voice and never invent facts about ` +
        `${OWNER}. You can build the whole post: add pictures with add_image, or get_upload_link for ` +
        "a file, add a short video with add_video, and format it with everything that body describes. " +
        "Then look at it with see_draft, on a desktop and a phone, and fix what looks wrong. Use " +
        `check_links and see_share_card too. Then ask ${OWNER} to open its editUrl and ` +
        "press “Publish now”. To publish it yourself later, ask for “Approve for Claude to publish " +
        "later” in the menu there instead, because publish_post refuses anything else. Drafts, notes and replies you delete can be brought back " +
        "for 30 days with restore_deleted. To launch a project, start with get_launches. To help answer people, start with get_comments. You may not have every tool, because each app is given " +
        "its own rights.",
    },
  );

  addReadingTools(server, desk);
  addLookingTools(server, desk);
  addVisitorTools(server, desk);
  addStatsTools(server, desk);

  // Tools an app wasn't given the right to use are left out entirely.
  if (can.includes("draft")) {
    addWritingTools(server, desk);
    addImageTools(server, desk);
  }
  if (can.includes("publish")) addPublishingTools(server, desk);
  if (can.includes("moderate")) addModerationTools(server, desk);
  if (can.includes("security")) addSecurityTools(server, desk);
  if (isMine) {
    addGrowthTools(server, desk);
    addVisitTools(server, desk);
    addLaunchTools(server, desk);
    addCommentTools(server, desk);
  }
  addDeletedTools(server, desk); // checks the rights itself, because each kind needs its own
  return server;
}
