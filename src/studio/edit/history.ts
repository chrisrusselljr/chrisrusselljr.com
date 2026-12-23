/** The edit page's list of earlier versions, each with a button that brings it back. */
import { call, find, make, timeAgo } from "../api";

interface Copy {
  at: string;
  editedBy: string;
}

export const historyDialog = find<HTMLDialogElement>("#history");

/** `myName` is what the server calls whoever is signed in. */
export async function openHistory(path: string, myName: string, bringBack: (at: string) => void) {
  const { copies } = await call<{ copies: Copy[] }>("GET", `${path}/history`);
  const rows = copies.map(({ at, editedBy }) => {
    const button = make("button", { type: "button", className: "plain" }, "Bring back");
    button.addEventListener("click", () => bringBack(at));
    const whose = editedBy === myName ? "Your" : `${editedBy}’s`;
    return make("li", {}, make("span", {}, `${whose} version, ${timeAgo(at)}`), button);
  });
  find("#copies").replaceChildren(...rows);
  find("#no-copies").hidden = rows.length > 0;
  historyDialog.showModal();
}
