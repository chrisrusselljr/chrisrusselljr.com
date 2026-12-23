/** Shared by the studio's lists, which all have a #status line and rows I can remove. */
import { call, find, make } from "./api";

/** Runs a request and shows what went wrong if it fails. */
export async function attempt(action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    find("#status").textContent = (error as Error).message;
  }
}

interface Removal {
  question: string;
  path: string;
  body?: object;
  /** What to do once it's gone. Otherwise its row is taken out of the list. */
  then?: () => Promise<void>;
}

/** A button that asks first, and then removes something. */
export function removeButton(label: string, { question, path, body, then }: Removal) {
  const button = make("button", { type: "button", className: "quiet" }, label);
  button.addEventListener("click", () =>
    attempt(async () => {
      if (!confirm(question)) return;
      await call("DELETE", path, body);
      if (then) await then();
      else button.closest("li")!.remove();
    }),
  );
  return button;
}
