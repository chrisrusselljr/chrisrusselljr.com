/** Shows an app that can act for someone, for the account and people pages. */
import { make, timeAgo } from "./api";
import { removeButton } from "./rows";

export interface Connection {
  id: string;
  app: string;
  can: string[];
  createdAt: string;
}

const WORDS: Record<string, string> = {
  draft: "write drafts",
  publish: "publish",
  moderate: "moderate",
};
const list = new Intl.ListFormat("en-GB");

/** The rights ticked in a form. */
export const ticked = (form: HTMLFormElement) => new FormData(form).getAll("can") as string[];

export function connectionRow({ id, app, can, createdAt }: Connection) {
  const what = `Can ${list.format(["read", ...can.map((right) => WORDS[right])])}`;
  return make(
    "li",
    {},
    make("div", {}, app, make("small", {}, `${what}. Connected ${timeAgo(createdAt)}`)),
    removeButton("Disconnect", { question: `Disconnect ${app}?`, path: `connections/${id}` }),
  );
}
