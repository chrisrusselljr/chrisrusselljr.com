/**
 * Whether someone said I can remember them. The server sets a cookie only after a yes, and this keeps
 * the answer in the browser, so that nobody is asked twice. netlify/lib/remembered.ts keeps the rest.
 */
import { isCountingOff } from "./privacy";

const KEY = "remember-me";
const DAY = 86_400_000;
/** Six months for a no. A yes is asked again sooner, while its cookie still works. */
const DAYS = { yes: 150, no: 180 };

type Answer = keyof typeof DAYS;

/** The answer someone gave, or null if they should be asked. */
export function readAnswer(): Answer | null {
  try {
    const [answer, until] = localStorage.getItem(KEY)?.split(" ") ?? [];
    return Number(until) > Date.now() ? (answer as Answer) : null;
  } catch {
    return null;
  }
}

/** Thrown when there's no Google account to link. */
export class NotSignedIn extends Error {}

/** With `account`, a yes also covers the Google account they're signed in with. */
export async function sendAnswer(answer: Answer, { account = false } = {}) {
  const earlier = localStorage.getItem(KEY);
  // Without storage the question would come back on every page, whatever they said.
  localStorage.setItem(KEY, `${answer} ${Date.now() + DAYS[answer] * DAY}`);
  const method = answer === "yes" ? "POST" : "DELETE";
  // It still arrives if they move on to another page right away.
  const response = await fetch("/api/reader", {
    method,
    keepalive: true,
    ...(account && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account }),
    }),
  }).catch(() => null);
  if (response?.ok) {
    dispatchEvent(new Event("remember-answer"));
    return;
  }
  if (earlier) localStorage.setItem(KEY, earlier);
  else localStorage.removeItem(KEY);
  if (account && response?.status === 401) throw new NotSignedIn();
  throw new Error("That didn’t save. Please try again.");
}

/** Whether anything is kept about this browser. Only the server can see the cookie. */
export async function isRemembered() {
  const response = await fetch("/api/reader");
  if (!response.ok) throw new Error("That didn’t load.");
  return (await response.json()).kept !== null;
}

/** Whether to ask. Not if their browser or an earlier choice already says no, or can't keep a choice. */
export const shouldAsk = () => mayAskAgain() && readAnswer() === null;

/** Whether someone who may have said yes can be asked about more. Never after a no. */
export function mayAskAgain() {
  try {
    localStorage.getItem(KEY);
  } catch {
    return false;
  }
  return !isCountingOff() && readAnswer() !== "no";
}
