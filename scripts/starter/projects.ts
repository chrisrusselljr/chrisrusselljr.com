/** What you've built, first one first. The pages and the AI tools all read this, so keep one here. */
import type { Project } from "./lib/projects.ts";

export const PROJECTS: Project[] = [
  {
    slug: "my-first-project",
    name: "My first project",
    tagline: "What it does, in a few words",
    description:
      "One or two sentences on what this project does and who it helps. Search results show this too.",
    about: ["What is it, and why did you make it?"],
    built: ["**The main part.** What you used, and why you chose it."],
    repo: "{{github}}/my-first-project",
    languages: ["TypeScript"],
    license: "MIT",
    startReading: [{ path: "README.md", why: "what it does and how to run it" }],
    post: "a-first-post",
  },
];
