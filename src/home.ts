/** The words and the photo on the home page. */
import type { Name as Craft } from "./components/Craft.astro";

/** A square photo, 336 pixels wide and shown at half that. */
export const PHOTO = {
  src: "/images/chris-small.webp",
  alt: "Chris Russell Jr. smiling at the camera in a white shirt, with a marsh behind",
};

/** The first thing people read about me. */
export const TOP_LINE =
  "I build enterprise software that AI agents can use, starting with purchasing and supply chain.";

/** One paragraph each. */
export const STORY = [
  "I started as a mechanical engineer, became a buyer at Volvo Cars and SpaceX, then a supply chain analyst. I kept automating my own reports until writing software was the job.",
  "Since 2023 I’ve built the software SpaceX buys with: purchase requests, purchase orders, approvals and payables. Often the best thing I can build is one less form to fill in, or one less approval to wait for. One change cut manual purchase requests by more than 500 a month. Another cut executive approvals by 30%.",
  "In 2026 I spent seven months as a founding member of SpaceX’s AI Platform team. I built MCP servers for four engineering applications: NX, Simcenter Femap, ANSA and META. Then I led the move to skill-based plugins, which did the same tasks with about 98% less code. I also wrote the benchmarks that measure agents on CAD and analysis work, and co-led the plugin marketplaces that other teams publish to.",
  "Now I’m bringing agents into purchasing and supply chain. I build the APIs they need to read, write and finish a task. I think business software should be agent-first: agents do the routine work, and people make the decisions.",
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
