import { curlQuotes } from "../lib/text";
import { FORMS, startEarly } from "./start-early";

/** Posts a form as JSON. Throws an error whose message can be shown to the visitor. */
export async function sendForm(form: HTMLFormElement, url: string) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
  } catch {
    throw new Error("That didn’t send. Please check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;
  if (res.status === 401) form.dispatchEvent(new Event("signed-out"));
  // Netlify's own limit answers without a reason.
  const reason =
    res.status === 429
      ? "That was a lot of tries. Please wait a few minutes and send it again."
      : "That didn’t send. Please try again.";
  throw new Error(curlQuotes(data?.error ?? reason));
}

/** Runs `send` when the form is submitted, and shows its error in the form if it fails. */
export function onSubmit(form: HTMLFormElement, send: () => Promise<void>) {
  const button = form.querySelector<HTMLButtonElement>("button.send")!;
  const status = form.querySelector<HTMLElement>("[role=status]")!;

  button.addEventListener("animationend", () => button.classList.remove("sent"));

  let isSending = false;
  button.disabled = false; // it can send now
  form.addEventListener("focusin", () => startEarly(FORMS));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSending) return;
    isSending = true;
    button.ariaDisabled = "true"; // really disabling it would drop the keyboard's place on the page
    status.textContent = "Sending…";
    try {
      await send();
      status.textContent = "";
      button.classList.add("sent"); // the paper plane takes off
    } catch (error) {
      status.textContent = (error as Error).message;
    }
    button.ariaDisabled = null;
    isSending = false;
  });
}

/** Ends a thank-you with the visitor's name, without doubling the full stop after a "Jr." */
export const toName = (name: string) => `, ${name.trim().replace(/\.$/, "")}.`;
