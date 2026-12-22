/** Shows an app that can act for someone, for the account and people pages. */
import { make, timeAgo } from "./api";
import { removeButton } from "./rows";

export interface Connection {
  id: string;
  app: string;
  can: string[];
  createdAt: string;
  /** When an access token stops working. */
  expires?: number;
}

const WORDS: Record<string, string> = {
  draft: "write drafts",
  publish: "publish",
  moderate: "moderate",
  security: "see who has access",
};
const list = new Intl.ListFormat("en-GB");

/** The rights ticked in a form. */
export const ticked = (form: HTMLFormElement) => new FormData(form).getAll("can") as string[];

export const shortDate = (date: number) =>
  new Date(date).toLocaleDateString("en-US", { dateStyle: "medium" });

export function connectionRow({ id, app, can, createdAt, expires }: Connection) {
  const what = `Can ${list.format(["read", ...can.map((right) => WORDS[right])])}`;
  const path = `connections/${id}`;
  if (!expires) {
    return make(
      "li",
      {},
      make("div", {}, app, make("small", {}, `${what}. Connected ${timeAgo(createdAt)}`)),
      removeButton("Disconnect", { question: `Disconnect ${app}?`, path }),
    );
  }
  const until = `${expires < Date.now() ? "Ended" : "Works until"} ${shortDate(expires)}`;
  return make(
    "li",
    {},
    make("div", {}, app, make("small", {}, `${what}. ${until}`)),
    removeButton("Delete", {
      question: `Delete ${app}? Anything using it stops working.`,
      path,
    }),
  );
}
