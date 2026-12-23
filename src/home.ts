/** The words and the photo on the home page. */
import type { Name as Craft } from "./components/Craft.astro";

/** A square photo, 336 pixels wide and shown at half that. */
export const PHOTO = {
  src: "/images/chris-small.webp",
  alt: "Chris Russell Jr. smiling at the camera in a white shirt, with a marsh behind",
};

/** The first thing people read about me. */
export const TOP_LINE =
  "I put AI agents to work in the messy parts of a business, starting with how companies buy things.";

/** One paragraph each. */
export const STORY = [
  "I trained as a mechanical engineer, became a buyer, then a supply chain analyst, and kept automating my own reports until writing software was the job.",
  "So I start with the person using it and what they’re trying to get done. Often the best thing I can build is one less form to fill in, or one less approval to wait for.",
  "These days that also means AI agents. I’ve built the integrations that let them work inside engineering software, and the tests that show whether they do it well. I think business software should be agent-first: agents do the legwork, and people make the decisions that matter.",
];

/**
 * One step per role, newest first, each with something that flies a little higher than the one below.
 * The resume page has the details.
 */
export const PATH: { years: string; role: string; craft: Craft; about: string }[] = [
  {
    years: "2023 to now",
    role: "Software engineer",
    craft: "Saucer",
    about:
      "SpaceX. Procurement and finance systems, then the AI Platform team, and now AI agents for purchasing.",
  },
  {
    years: "2021 to 2023",
    role: "Supply chain systems analyst",
    craft: "Rocket",
    about: "SpaceX. Python and SQL that kept production milestones and part data in sync.",
  },
  {
    years: "2019 to 2021",
    role: "Buyer",
    craft: "Airliner",
    about: "Volvo Cars, then SpaceX. Steel, paint and stampings, then machined parts for Dragon.",
  },
  {
    years: "2017 to 2019",
    role: "Supply chain analyst",
    craft: "Balloon",
    about: "TRU Simulation + Training. Connected engineering and operations on procurement.",
  },
  {
    years: "2015 to 2017",
    role: "Mechanical engineer",
    craft: "PaperPlane",
    about: "TRU Simulation + Training. Upgrades and repairs for C-17 training systems.",
  },
];
