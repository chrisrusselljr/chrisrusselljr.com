/** A short message at the bottom of the page. Its markup is in components/Toast.astro. */
const SECONDS = 6;
let timer: number;

export function showToast(text: string, link?: { text: string; href: string }) {
  const toast = document.querySelector<HTMLElement>("#toast")!;
  toast.querySelector("span")!.textContent = text;

  const anchor = toast.querySelector("a")!;
  anchor.hidden = !link;
  if (link) Object.assign(anchor, { textContent: link.text, href: link.href });

  toast.classList.add("shown");
  hideLater(toast);
}

/** Stays up for as long as someone is pointing at it or has tabbed to its link. */
function hideLater(toast: HTMLElement) {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (toast.matches(":hover, :focus-within")) hideLater(toast);
    else toast.classList.remove("shown");
  }, SECONDS * 1000);
}
