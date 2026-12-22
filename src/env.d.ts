type NetlifyLocals = import("@astrojs/netlify").NetlifyLocals;

declare namespace App {
  // Adds `Astro.locals.netlify`, which says whether this is a preview or the live site.
  interface Locals extends NetlifyLocals {}
}
