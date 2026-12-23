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

export function setRole(role: Role | null) {
  if (role) localStorage.setItem("role", role);
  else localStorage.removeItem("role");
}
