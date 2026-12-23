/** A short message at the bottom of the page. Its markup is in components/Toast.astro. */
import { LINKEDIN } from "../config";

const SECONDS = 6;
let timer: number;

interface Extras {
  /** `count` is the name its clicks are counted under. Without one, that's where it goes. */
  link?: { text: string; href: string; count?: string };
  /** Leaves out the tick, because it would say that everything went well. */
  isProblem?: boolean;
}

export function showToast(text: string, { link, isProblem = false }: Extras = {}) {
  const toast = document.querySelector<HTMLElement>("#toast")!;
  toast.querySelector("span")!.textContent = text;

  const anchor = toast.querySelector("a")!;
  anchor.hidden = !link;
  if (link) {
    Object.assign(anchor, { textContent: link.text, href: link.href });
    anchor.target = anchor.host === location.host ? "" : "_blank";
    anchor.dataset.count = link.count ?? "";
  }

  toast.classList.toggle("problem", isProblem);
  toast.classList.add("shown");
  hideLater(toast);
}

/** Goes with a thank-you, when someone has just said hello. */
export const FOLLOW = { text: "Follow me on LinkedIn", href: LINKEDIN, count: "follow-linkedin" };

/** Stays up for as long as someone is pointing at it or has tabbed to its link. */
function hideLater(toast: HTMLElement) {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (toast.matches(":hover, :focus-within")) hideLater(toast);
    else toast.classList.remove("shown");
  }, SECONDS * 1000);
}
