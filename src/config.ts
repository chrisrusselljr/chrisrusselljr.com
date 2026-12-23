/**
 * Who this site belongs to, and what it says about them in search results and link previews.
 * Every page, email and AI tool takes these from here. The rest of what's personal is the home
 * page's words in src/home.ts, the resume in public/resume.json, and the posts and pictures.
 */

/** The site's own address, with www if it uses it. Signing in only works there. */
export const SITE = "https://www.chrisrusselljr.com";
export const HOST = new URL(SITE).host;
/** Says that a new post's address really came from this site. Anyone can read it at /indexnow.txt. */
export const INDEXNOW_KEY = "52598a6becfe48548329b67a939d24bd";
export const DOMAIN = HOST.replace(/^www\./, "");

export const NAME = "Chris Russell Jr.";
/** What the studio and AI tools call me. */
export const OWNER = "Chris";
/** My name as others may write it. */
export const ALSO_KNOWN_AS = "Chris Russell";
/** Nobody else can post under any of these first names with my last name. */
export const FIRST_NAMES = ["Chris", "Christopher"];
export const LAST_NAME = "Russell";
export const JOB = {
  title: "Senior software engineer",
  company: "SpaceX",
  url: "https://www.spacex.com/",
};

/** Follows my name in the home page's title. */
export const TAGLINE = "Software engineer, supply chain and AI agents";
export const DESCRIPTION =
  "Senior software engineer at SpaceX. I build the software that purchasing teams use.";
/** What search results say about me. They have room for more than the line above. */
export const SUMMARY =
  "Senior software engineer at SpaceX. I was a buyer and a supply chain analyst. Now I build procurement software and put AI agents to work.";
export const TOPICS = [
  "Procurement",
  "Supply chain management",
  "AI agents",
  "Model Context Protocol",
];

export const BLOG_TITLE = "Notes on work, teams and building software";
export const BLOG_DESCRIPTION = `${BLOG_TITLE}, by ${NAME}, a senior software engineer at SpaceX.`;
export const PROJECTS_DESCRIPTION = `Software by ${NAME} that you can use, read and take apart, with the code and how each one is built.`;
export const MESSAGE_DESCRIPTION =
  "Write to me about procurement software, AI agents or anything else. Your message goes straight to my inbox.";
export const RESUME_TITLE = "Resume: supply chain to AI agents";
export const RESUME_DESCRIPTION =
  "Buyer, supply chain analyst, then senior software engineer at SpaceX. What I’ve built in procurement systems and AI agents, role by role.";

export const LINKEDIN = "https://www.linkedin.com/in/chrisrusselljr/";
/** Can be empty, and then nothing links to it. */
export const X: string = "https://x.com/chrisrusselljr";
export const X_NAME = X && new URL(X).pathname.replaceAll("/", "");
export const GITHUB = "https://github.com/chrisrusselljr";
export const EMAIL = "chris.russell02@gmail.com";
