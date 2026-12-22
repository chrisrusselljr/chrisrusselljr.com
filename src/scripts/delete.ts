/**
 * The Delete button on a note or a reply. Everyone's have one, and it only shows for someone who may
 * use it: an admin, or the visitor who wrote it and is signed in with Google. The server decides
 * again when it's pressed.
 */
import { canModerate } from "../lib/owner";
import { showToast } from "./toast";

/** What the visitor who's signed in wrote. GoogleSignIn.astro says so once it knows. */
let mine = new Set<string>();

const mayDelete = (id: string) => canModerate() || mine.has(id);

/** Shows and hides the buttons in `lists` as a visitor signs in or out. */
export function followSignIn(form: HTMLFormElement, lists: ParentNode) {
  form.addEventListener("visitor", (event) => {
    mine = new Set((event as CustomEvent<string[]>).detail);
    for (const button of lists.querySelectorAll<HTMLElement>("[data-delete]")) {
      button.hidden = !mayDelete(button.dataset.delete!);
    }
  });
}

/** Something this visitor has just posted. */
export const addMine = (id: string) => mine.add(id);

interface Written {
  id: string;
  name: string;
}

interface Options {
  what: "note" | "reply";
  path: string;
  /** Takes it off the page. */
  remove: () => void;
  /** What to do when an admin's sign-in has run out, besides saying so. */
  signInAgain?: () => void;
}

export function deleteButton({ id, name }: Written, { what, path, remove, signInAgain }: Options) {
  const button = document.createElement("button");
  Object.assign(button, { type: "button", className: "plain", textContent: "Delete" });
  button.dataset.delete = id;
  button.hidden = !mayDelete(id);
  button.ariaLabel = `Delete the ${what} from ${name}`;

  // Nothing is kept of what visitors delete themselves, so they press it twice. That goes for an
  // admin's own too, in case only their Google sign-in still works.
  let isSure = false;
  function say(text: string, label: string | null = null) {
    button.textContent = text;
    button.ariaLabel = label;
  }
  button.addEventListener("blur", () => {
    if (isSure) say("Delete", `Delete the ${what} from ${name}`);
    isSure = false;
  });

  button.addEventListener("click", async () => {
    if (!isSure && (mine.has(id) || !canModerate())) {
      isSure = true;
      say("Delete for good?");
      button.focus(); // Safari doesn't focus a button that's clicked, and leaving it means no
      return;
    }
    const res = await fetch(path, { method: "DELETE", body: JSON.stringify({ id }) }).catch(
      () => null,
    );
    if (res?.ok) {
      remove();
      showToast(what === "note" ? "Note deleted" : "Reply deleted");
    } else if (res?.status === 401) {
      say("Sign in to delete");
      if (canModerate()) signInAgain?.();
    } else {
      say("Didn’t delete. Try again");
    }
  });
  return button;
}
