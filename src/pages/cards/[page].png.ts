/** Link preview pictures for the main pages, drawn once when the site is built. */
import type { APIContext, GetStaticPaths } from "astro";
import { BLOG_TITLE } from "../../config";
import { drawCard } from "../../lib/card";

const TITLES = {
  writing: BLOG_TITLE,
  guestbook: "Stop by and sign the guestbook",
  message: "Send me a message",
  resume: "Resume",
  agents: "AI agents are welcome here",
  privacy: "What this site counts, and what it never keeps",
};

export const getStaticPaths = (() =>
  Object.entries(TITLES).map(([page, title]) => ({
    params: { page },
    props: { title },
  }))) satisfies GetStaticPaths;

export async function GET({ props }: APIContext<{ title: string }>) {
  return new Response(new Uint8Array(await drawCard(props.title)), {
    headers: { "Content-Type": "image/png" },
  });
}
