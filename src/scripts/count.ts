/**
 * Counts this page view, and how much of a post gets read. netlify/lib/stats/stats.ts explains
 * what is kept. Nothing here can tell two visitors apart. If someone said I can remember them, the
 * browser sends their cookie along, and netlify/lib/stats/remembered.ts keeps their history.
 */
import { isFinished, PARTS, type Reading } from "../lib/reading";
import { did } from "./footfall";
import { isCountingOff } from "./privacy";

/** With no scrolling, tapping or typing for this long, the reader has probably left. */
const IDLE_SECONDS = 60;

if (!isCountingOff()) start();

function start() {
  const view = {
    id: crypto.randomUUID(),
    day: new Date().toISOString().slice(0, 10),
    path: location.pathname,
    source: findSource(),
    campaign: findTag("utm_campaign"),
    clicks: [] as string[],
    reading: undefined as Reading | undefined,
  };
  const post = document.querySelector<HTMLElement>("[data-reading]");
  if (post) view.reading = watchReading(post);

  document.addEventListener(
    "click",
    (event) => {
      const name = nameClick(event.target as Element);
      if (name && view.clicks.length < 20) view.clicks.push(name);
    },
    { capture: true },
  );

  // Phones often close a page without any other warning, so this is the moment to send.
  // Coming back and leaving again sends a newer copy, which replaces this one.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && !isCountingOff()) {
      navigator.sendBeacon("/api/count", JSON.stringify(view));
    }
  });
}

/** Where the visitor came from: a ?utm_source= tag, another site, or "direct". */
function findSource() {
  const tag = findTag("utm_source");
  if (tag) return tag;
  const from = URL.parse(document.referrer);
  if (!from) return "direct";
  if (from.host === location.host) return undefined;
  return from.hostname.replace(/^www\./, "").slice(0, 60);
}

/** A tag that someone put on the end of a link to the site. */
function findTag(name: string) {
  const tag = new URLSearchParams(location.search).get(name);
  return tag?.replace(/[^\w.-]/g, "").slice(0, 60) || undefined;
}

/** Names a link by where it goes, or anything else by its data-count attribute. */
function nameClick(target: Element) {
  const element = target.closest<HTMLElement>("a[href], [data-count]");
  if (!element) return null;
  if (element.dataset.count) return element.dataset.count;
  const { protocol, host, pathname } = element as HTMLAnchorElement;
  if (protocol === "mailto:") return "email";
  const name = host === location.host ? pathname : host.replace(/^www\./, "") + pathname;
  return name.replace(/[^\w./-]/g, "").slice(0, 80);
}

/** Every second that someone is reading, notes which tenth of the post they're on. */
function watchReading(post: HTMLElement): Reading {
  const reading: Reading = {
    words: post.innerText.split(/\s+/).filter(Boolean).length || 1,
    reached: 0,
    seconds: Array(PARTS).fill(0),
  };

  let lastActive = performance.now();
  for (const type of ["scroll", "pointermove", "pointerdown", "keydown"]) {
    addEventListener(type, () => (lastActive = performance.now()), { passive: true });
  }

  let finished = false;
  setInterval(() => {
    if (document.hidden || performance.now() - lastActive > IDLE_SECONDS * 1000) return;
    const { top, height, bottom } = post.getBoundingClientRect();
    if (bottom < 0) return;

    const seen = Math.ceil(((innerHeight - top) / height) * PARTS);
    reading.reached = Math.max(reading.reached, Math.min(PARTS, Math.max(0, seen)));

    // A post shorter than two screens is mostly visible at once, so there's no telling
    // which part someone is on. Sharing the time out keeps it from looking like a pause.
    if (height < innerHeight * 2) {
      reading.seconds = reading.seconds.map((spent) => spent + 1 / PARTS);
    } else {
      // People read near the top of the screen at the start of a post and near the bottom at
      // the end. How far they've scrolled, from first line to last, follows that.
      const scrolled = scrollY / (scrollY + bottom - innerHeight);
      const part = Math.min(PARTS - 1, Math.max(0, Math.floor(scrolled * PARTS)));
      reading.seconds[part] += 1;
    }
    if (!finished && isFinished(reading)) {
      finished = true;
      did("Finished a post");
    }
  }, 1000);

  return reading;
}
