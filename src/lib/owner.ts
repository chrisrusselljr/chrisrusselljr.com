/**
 * Remembers in this browser that it's mine, so the public pages can show me a way back
 * to the studio. It unlocks nothing: the server checks the real sign-in every time.
 */
export function isOwner() {
  try {
    return localStorage.getItem("owner") === "yes";
  } catch {
    return false; // Some visitors block storage, and they aren't me.
  }
}

export function setOwner(yes: boolean) {
  if (yes) localStorage.setItem("owner", "yes");
  else localStorage.removeItem("owner");
}
