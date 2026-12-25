/**
 * Remembers in this browser that someone here can sign in, and as what, so the public pages can
 * show a way back to the studio. It unlocks nothing: the server checks the real sign-in every time.
 */
import type { Role } from "../../netlify/lib/accounts/accounts";

function read() {
  try {
    return localStorage.getItem("role") as Role | null;
  } catch {
    return null; // Some visitors block storage, and they don't sign in here.
  }
}

export const isOwner = () => read() === "owner";
export const canSignIn = () => read() !== null;
export const canModerate = () => isOwner() || read() === "admin";

const NUMBERS = "last-numbers";

/** The numbers the stats page showed last, to show again until the newest arrive. None are about one reader. */
export function lastNumbers(): string | null {
  try {
    return localStorage.getItem(NUMBERS);
  } catch {
    return null;
  }
}

export function keepNumbers(numbers: string) {
  try {
    localStorage.setItem(NUMBERS, numbers);
  } catch {
    // The next visit waits for the newest ones, as it would have without this.
  }
}

/** They're only for people who can sign in, so they go when someone signs out. */
export function forgetNumbers() {
  try {
    localStorage.removeItem(NUMBERS);
  } catch {
    // Then none were kept.
  }
}

export function setRole(role: Role | null) {
  if (role) localStorage.setItem("role", role);
  else {
    localStorage.removeItem("role");
    forgetNumbers();
  }
}
