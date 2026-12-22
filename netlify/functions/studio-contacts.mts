/**
 * The email addresses people left with a note or a reply. Only for me.
 *
 *   GET    /api/studio/contacts    everyone who left one, newest first
 *   DELETE /api/studio/contacts    { source, id }    forget the address, and keep what they wrote
 */
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import type { Me } from "../lib/auth.ts";
import { openReplies } from "../lib/replies.ts";
import { fail, reply } from "../lib/reply.ts";
import { openStore } from "../lib/store.ts";
import { mustBeOwner, signedInOnly } from "../lib/studio.ts";

export const config: Config = { path: "/api/studio/contacts" };

const Contact = z.object({ source: z.enum(["guestbook", "replies"]), id: z.string().min(1) });

export default signedInOnly(async (request: Request, context: Context, me: Me) => {
  mustBeOwner(me); // they were only promised to me
  const stores = { guestbook: openStore(context), replies: openReplies(context) };

  if (request.method === "GET") {
    const lists = await Promise.all(
      Object.entries(stores).map(async ([source, store]) => {
        const addresses = await store.listAddresses();
        return Promise.all(
          addresses.map(async ({ id, email }) => {
            const { name, message, createdAt } = (await store.find(id)) ?? {};
            const post = source === "replies" ? id.split("/")[0] : undefined;
            return { source, id, email, name, message, createdAt, post };
          }),
        );
      }),
    );
    const contacts = lists.flat().sort((a, b) => time(b).localeCompare(time(a)));
    return reply({ contacts });
  }
  if (request.method === "DELETE") {
    const { source, id } = Contact.parse(await request.json());
    await stores[source].forgetAddress(id);
    return reply({ ok: true });
  }
  return fail(405, "Not allowed.");
});

const time = ({ createdAt = "" }: { createdAt?: string }) => createdAt;
