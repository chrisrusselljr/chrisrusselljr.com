/** The words and the photo on the home page. */
import type { Name as Craft } from "./components/Craft.astro";

/** A square photo, 336 pixels wide and shown at half that. */
export const PHOTO = {
  src: "/images/photo.png",
  alt: "{{name}}",
};

/** The first thing people read about you. */
export const TOP_LINE = "Say what you do, and who it helps, in one sentence.";

/** One paragraph each. */
export const STORY = [
  "How did you get here? Two or three sentences are plenty.",
  "What do you care about in your work, and what does that look like day to day?",
];

/**
 * One step per role, newest first. The resume page has the details. Each has a drawing from
 * src/components/Craft.astro: PaperPlane, Balloon, Airliner, Rocket or Saucer.
 */
export const PATH: { years: string; role: string; craft: Craft; about: string }[] = [
  {
    years: "{{year}} to now",
    role: "{{job}}",
    craft: "PaperPlane",
    about: "{{company}}. What you do there, in one line.",
  },
];
