/**
 * The right half of the editor: the real page, in a frame, kept up to date as I type.
 * It uses the same Markdown code as the site, so what I see is what readers will get.
 */
import type { Editor } from "@tiptap/core";
import { renderMarkdown } from "../../netlify/lib/posts/markdown";
import { curlQuotes, readingTime } from "../lib/text";
import { find } from "./api";

/** How wide the page thinks its window is, at least. It's scaled down when there's less room. */
const WIDTHS = { desktop: 800, phone: 390 };
export type Device = keyof typeof WIDTHS;

const DELAY = 120;

type ReadFields = () => { title: string; description: string };

export function createPreview(id: string, editor: Editor, readFields: ReadFields) {
  const stage = find("#stage");
  const frame = find<HTMLIFrameElement>("#frame");
  const writing = find("#writing");
  let device: Device = "desktop";
  let timer: number | undefined;
  let latest = 0;

  const page = () => frame.contentDocument;
  const blocks = () => [...(page()?.querySelector(".prose")?.children ?? [])] as HTMLElement[];

  async function draw() {
    const turn = ++latest;
    const body = editor.getMarkdown();
    const html = await renderMarkdown(body);
    const article = page()?.querySelector("article");
    const text = article?.querySelector(".prose");
    // A slower, older render must not replace a newer one.
    if (turn !== latest || !article || !text) return;
    const { title, description } = readFields();
    find("h1", article).textContent = curlQuotes(title || "Untitled");
    find(".description", article).textContent = curlQuotes(description);
    find(".reading-time", article).textContent = readingTime(body);
    replaceChanged(text, html);
  }

  function resize() {
    const width = device === "phone" ? WIDTHS.phone : Math.max(WIDTHS.desktop, stage.clientWidth);
    const scale = Math.min(1, stage.clientWidth / width);
    frame.style.width = `${width}px`;
    frame.style.height = `${stage.clientHeight / scale}px`;
    frame.style.transform = `scale(${scale})`;
    frame.style.marginLeft = `${Math.max(0, (stage.clientWidth - width * scale) / 2)}px`;
  }

  /** Scrolls the page to the same paragraph that's at the top of the writing side. */
  function follow() {
    const top = writing.getBoundingClientRect().top + 80;
    const mine = [...editor.view.dom.children];
    const index = mine.findIndex((block) => block.getBoundingClientRect().bottom > top);
    const target = blocks()[index];
    const view = frame.contentWindow;
    if (!view) return;
    if (index <= 0 || !target) return view.scrollTo({ top: index === 0 ? 0 : view.scrollY });
    view.scrollTo({ top: target.getBoundingClientRect().top + view.scrollY - 40 });
  }

  frame.addEventListener("load", () => {
    // Following a link in here would lose the preview.
    page()?.addEventListener("click", (event) => event.preventDefault(), { capture: true });
    draw();
  });
  new ResizeObserver(resize).observe(stage);
  writing.addEventListener("scroll", follow, { passive: true });
  frame.src = `/studio/preview/${id}/?live`;

  return {
    update() {
      clearTimeout(timer);
      timer = window.setTimeout(draw, DELAY);
    },
    setDevice(next: Device) {
      device = next;
      resize();
    },
  };
}

/** Swaps only the blocks that differ, so pictures don't flash on every keystroke. */
function replaceChanged(target: Element, html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const next = [...template.content.children];
  next.forEach((block, index) => {
    const current = target.children[index];
    if (!current) target.append(block);
    else if (current.outerHTML !== block.outerHTML) current.replaceWith(block);
  });
  while (target.children.length > next.length) target.lastElementChild!.remove();
}
