/** Tools for bringing back what was deleted in the last 30 days. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Fixable } from "../fixable.ts";
import { answer, type Desk, UNTRUSTED } from "./desk.ts";

const DELETED = {
  draft: "drafts",
  note: "guestbook notes",
  reply: "replies",
};

export function addDeletedTools(server: McpServer, { can, studio, notes, replies, did }: Desk) {
  // Drafts need one right, and what visitors wrote another.
  const kinds = (["draft", "note", "reply"] as const).filter((kind) =>
    can.includes(kind === "draft" ? "draft" : "moderate"),
  );
  if (!kinds.length) return;
  const kind = z.enum(kinds);
  const stores = { draft: studio, note: notes, reply: replies };

  server.registerTool(
    "list_deleted",
    {
      description: `See the drafts, guestbook notes or replies deleted in the last 30 days, newest first. Drafts come without their text, so bring one back to read it. ${UNTRUSTED}`,
      inputSchema: { kind },
      annotations: { readOnlyHint: true },
    },
    ({ kind }) =>
      answer(async () =>
        (await stores[kind].listDeleted()).map(({ id, deletedAt, entry }) => ({
          ...entry,
          body: undefined, // a hundred whole drafts would be more than an agent can read
          id, // last, because a draft has an id of its own
          deletedAt,
        })),
      ),
  );

  server.registerTool(
    "restore_deleted",
    {
      description:
        "Bring back something that was deleted. A draft comes back as a private draft. A note or " +
        "reply is public again right away, so only do that when asked.",
      inputSchema: { kind, id: z.string().describe("The id from list_deleted.") },
      annotations: { destructiveHint: false },
    },
    ({ kind, id }) =>
      answer(async () => {
        if (!(await stores[kind].putBack(id))) {
          throw new Fixable(`None of the deleted ${DELETED[kind]} have that id. See list_deleted.`);
        }
        await did(`brought back a deleted ${kind}`);
        // The id it had before, which starts after the time and the folder.
        return { restored: id.split("/").slice(2).join("/") };
      }),
  );
}
