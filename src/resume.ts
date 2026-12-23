/**
 * My resume, from public/resume.json. AI agents read that file, so the page and the agents always
 * agree. It's in the JSON Resume format (https://jsonresume.org), and these are the parts used here.
 */
import data from "../public/resume.json" with { type: "json" };

export interface Job {
  name: string;
  position: string;
  location?: string;
  /** Year and month, such as 2026-11. */
  startDate: string;
  /** Left out for a job I still have. */
  endDate?: string;
  summary?: string;
  highlights?: string[];
}

interface Degree {
  institution: string;
  url?: string;
  studyType: string;
  area?: string;
  startDate: string;
  endDate: string;
}

interface Resume {
  basics: { label: string; image: string; summary: string };
  /** Newest first, with roles at the same employer next to each other. */
  work: Job[];
  education: Degree[];
  projects: { name: string; description: string; url: string; keywords?: string[] }[];
  skills: { name: string; keywords: string[] }[];
  meta: { lastModified: string };
}

const resume: Resume = data;
export default resume;
