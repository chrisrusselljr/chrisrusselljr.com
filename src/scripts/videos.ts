/**
 * Plays a post's videos while they're on screen, without sound. Nothing starts by itself for people
 * who ask their device for less motion. Everyone has the controls, and once a reader pauses a video
 * or turns its sound on, it's left to them.
 */
const calm = matchMedia("(prefers-reduced-motion: reduce)");
/** Videos that were paused here, because they went off screen. */
const paused = new WeakSet<Element>();

const watcher = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      const video = target as HTMLVideoElement;
      if (calm.matches || !video.muted) continue;
      if (isIntersecting)
        video.play().catch(() => {}); // the browser may not allow it
      else if (!video.paused) {
        paused.add(video);
        video.pause();
      }
    }
  },
  { threshold: 0.25 },
);

for (const video of document.querySelectorAll<HTMLVideoElement>(".prose video")) {
  video.addEventListener("pause", () => {
    if (!paused.delete(video)) watcher.unobserve(video);
  });
  watcher.observe(video);
}
