/**
 * Whether someone said I can remember them. The server sets a cookie only after a yes, and this keeps
 * the answer in the browser, so that nobody is asked twice. netlify/lib/stats/remembered.ts keeps the
 * rest.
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

/** A yes also covers the Google account they sign in with, because everywhere that asks says so. */
export async function sendAnswer(answer: Answer) {
  const earlier = localStorage.getItem(KEY);
  // Without storage the question would come back on every page, whatever they said.
  localStorage.setItem(KEY, `${answer} ${Date.now() + DAYS[answer] * DAY}`);
  const method = answer === "yes" ? "POST" : "DELETE";
  // It still arrives if they move on to another page right away.
  const response = await fetch("/api/reader", {
    method,
    keepalive: true,
    ...(answer === "yes" && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ google: true }),
    }),
  }).catch(() => null);
  if (response?.ok) {
    dispatchEvent(new Event("remember-answer"));
    return;
  }
  if (earlier) localStorage.setItem(KEY, earlier);
  else localStorage.removeItem(KEY);
  throw new Error("That didn’t save. Please try again.");
}

/** Whether anything is kept about this browser. Only the server can see the cookie. */
export async function isRemembered() {
  const response = await fetch("/api/reader");
  if (!response.ok) throw new Error("That didn’t load.");
  return (await response.json()).kept !== null;
}

/**
 * For someone who just signed in. If the yes in this browser was from another person, the server has
 * let go of it, so this person gets to answer for themselves.
 */
export async function checkWhoseAnswer() {
  if (readAnswer() === "yes" && !(await isRemembered())) localStorage.removeItem(KEY);
}

/** Whether to ask. Not if their browser or an earlier choice already says no, or can't keep a choice. */
export function shouldAsk() {
  try {
    localStorage.getItem(KEY);
  } catch {
    return false;
  }
  return !isCountingOff() && readAnswer() === null;
}
