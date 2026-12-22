import { curlQuotes } from "../lib/text";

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
  if (res.status === 429) {
    throw new Error("That was a lot of tries. Please wait a few minutes and send it again.");
  }
  const data = await res.json().catch(() => ({ error: "That didn’t send. Please try again." }));
  if (!res.ok) throw new Error(curlQuotes(data.error));
  return data;
}

/** Runs `send` when the form is submitted, and shows its error in the form if it fails. */
export function onSubmit(form: HTMLFormElement, send: () => Promise<void>) {
  const button = form.querySelector("button")!;
  const status = form.querySelector<HTMLElement>("[role=status]")!;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    status.textContent = "";
    try {
      await send();
    } catch (error) {
      status.textContent = (error as Error).message;
    }
    button.disabled = false;
  });
}
