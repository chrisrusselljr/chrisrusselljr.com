/**
 * Remembers in this browser that it's mine, so the public pages can show me a way back
 * to the studio. It unlocks nothing: the server checks the real sign-in every time.
 */
export const isOwner = () => localStorage.getItem("owner") === "yes";

export function setOwner(yes: boolean) {
  if (yes) localStorage.setItem("owner", "yes");
  else localStorage.removeItem("owner");
}
