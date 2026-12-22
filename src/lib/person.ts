/**
 * Who I am, in the form search engines read (https://schema.org/Person). Every page points to the
 * same `@id`, so that my posts, this site, LinkedIn and GitHub are all matched to one person, and
 * not to someone else with my name.
 */
import resume from "../../public/resume.json";
import { GITHUB, LINKEDIN, NAME, X } from "../config";

/** What search results say about me. They have room for more than the line under my name. */
export const SUMMARY =
  "Senior software engineer at SpaceX. I was a buyer and a supply chain analyst. Now I build procurement software and put AI agents to work.";

/** Just enough to say who wrote something. */
export const author = (site: URL) => ({
  "@type": "Person",
  "@id": new URL("/#chris", site).href,
  name: NAME,
  url: site.href,
});

export const person = (site: URL) => ({
  ...author(site),
  alternateName: "Chris Russell",
  description: SUMMARY,
  image: resume.basics.image,
  jobTitle: resume.basics.label,
  worksFor: { "@type": "Organization", name: "SpaceX", url: "https://www.spacex.com/" },
  alumniOf: resume.education.map(({ institution, url }) => ({
    "@type": "CollegeOrUniversity",
    name: institution,
    url,
  })),
  knowsAbout: ["Procurement", "Supply chain management", "AI agents", "Model Context Protocol"],
  sameAs: [LINKEDIN, X, GITHUB],
});
