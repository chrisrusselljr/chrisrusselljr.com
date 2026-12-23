/**
 * Who I am, in the form search engines read (https://schema.org/Person). Every page points to the
 * same `@id`, so that my posts, this site, LinkedIn and GitHub are all matched to one person, and
 * not to someone else with my name.
 */
import resume from "../resume";
import { ALSO_KNOWN_AS, GITHUB, JOB, LINKEDIN, NAME, OWNER, SUMMARY, TOPICS, X } from "../config";
import { slugify } from "./text";

/** Just enough to say who wrote something. */
export const author = (site: URL) => ({
  "@type": "Person",
  "@id": new URL(`/#${slugify(OWNER)}`, site).href,
  name: NAME,
  url: site.href,
});

export const person = (site: URL) => ({
  ...author(site),
  alternateName: ALSO_KNOWN_AS,
  description: SUMMARY,
  image: resume.basics.image,
  jobTitle: resume.basics.label,
  worksFor: { "@type": "Organization", name: JOB.company, url: JOB.url },
  alumniOf: resume.education.map(({ institution, url }) => ({
    "@type": "CollegeOrUniversity",
    name: institution,
    url,
  })),
  knowsAbout: TOPICS,
  sameAs: [LINKEDIN, X, GITHUB].filter(Boolean),
});
