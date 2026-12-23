/**
 * What a project is, and how it's told to AI agents and search engines. src/projects.ts has the
 * projects themselves.
 */
import type { Release } from "../../netlify/lib/releases.ts";
import { NAME, SITE } from "../config.ts";
import { posterOf } from "../../netlify/lib/posts/images.ts";
import { afterProject } from "./next-steps.ts";
import type { PostSummary } from "./posts.ts";

export interface Picture {
  src: string;
  width: number;
  height: number;
}
/** `about` says what it shows, for people who can't see it. */
type Figure = Picture & { about: string; caption: string };

export interface Project {
  /** The end of its address. */
  slug: string;
  name: string;
  /** Follows the name in search results, so keep it under 40 characters. */
  tagline: string;
  /** For search results and lists, in 50 to 165 characters. */
  description: string;
  /** What it is and how it's built, one paragraph or point each. These can have links and bold in Markdown. */
  about: string[];
  built: string[];
  /** What someone needs to use it. */
  needs?: string;
  /** Its address on GitHub. */
  repo: string;
  /** The main one first. */
  languages: string[];
  /** Its short name, such as MIT. The repository has the text in a file called LICENSE. */
  license: string;
  /** What people download, as it's called in each release. */
  app?: { file: string; system: string; requires: string };
  /** A video that's on this site already, with its poster beside it. It stays public even if no post uses it. */
  video?: { src: string; about: string; caption: string; seconds: number; addedAt: string };
  /** Its icon, and what it looks like in use. The cover leads to its page, with the chat behind it. */
  pictures?: {
    icon: string;
    cover: Picture;
    chat: Figure;
    work: Figure;
  };
  /** Files, or folders with a slash at the end. */
  startReading: { path: string; why: string }[];
  /** The end of the first address its post had, which still finds the post after it moves. */
  post?: string;
}

/** What's looked up when someone asks, because it changes without a new build. */
export interface Latest {
  release?: Release;
  post?: PostSummary;
}

export const pathOf = ({ slug }: Project) => `/projects/${slug}/`;
export const cloneCommand = ({ repo }: Project) => `git clone ${repo}.git`;
export const issuesOf = ({ repo }: Project) => `${repo}/issues`;
export const licenseOf = ({ repo }: Project) => `${repo}/blob/HEAD/LICENSE`;
export const fileIn = ({ repo }: Project, path: string) =>
  `${repo}/${path.endsWith("/") ? "tree" : "blob"}/HEAD/${path.replace(/\/$/, "")}`;
/** GitHub sends this address on to the newest version. */
export const downloadOf = ({ repo, app }: Project) =>
  app && `${repo}/releases/latest/download/${app.file}`;

const isAbout = (project: Project, { url, firstUrl }: PostSummary) =>
  project.post !== undefined && [url, firstUrl].includes(`/blog/${project.post}/`);
export const findPost = (project: Project, posts: PostSummary[]) =>
  posts.find((post) => isAbout(project, post));
export const findProject = (projects: Project[], post: PostSummary) =>
  projects.find((project) => isAbout(project, post));

const markdownOf = (path: string) => path.replace(/\/$/, ".md");

/** The facts, for programs. `origin` is this copy of the site, so that links work on a preview too. */
export function asJson(project: Project, { release, post }: Latest, origin: string | URL) {
  const link = (path: string) => new URL(path, origin).href;
  const { slug, name, description, repo, languages, license, startReading } = project;
  return {
    project: slug,
    name,
    description,
    url: link(pathOf(project)),
    markdown: link(markdownOf(pathOf(project))),
    repo,
    clone: cloneCommand(project),
    languages,
    license,
    latestRelease: release ?? null,
    download: downloadOf(project),
    startReading: startReading.map(({ path, why }) => ({ path, why, url: fileIn(project, path) })),
    issues: issuesOf(project),
    post: post && {
      post: post.url.split("/")[2],
      title: post.title,
      url: link(post.url),
      markdown: link(markdownOf(post.url)),
    },
  };
}

/** Everything about a project, for AI agents. */
export function asMarkdown(project: Project, latest: Latest, origin: string | URL) {
  const { name, description, about, built, needs, languages, license, video } = project;
  const { release, post } = latest;
  const link = (path: string) => new URL(path, origin).href;
  const facts = [
    `Made by: ${NAME}`,
    `Page: ${new URL(pathOf(project), SITE)}`,
    `Code: ${project.repo}`,
    `Clone it: \`${cloneCommand(project)}\``,
    `Written in: ${languages.join(", ")}`,
    `License: [${license}](${licenseOf(project)})`,
    release &&
      `Latest release: [${release.version}](${release.url}), ${release.publishedAt.slice(0, 10)}`,
    project.app && `Download for ${project.app.system}: ${downloadOf(project)}`,
    video && `Video: [${video.about}](${new URL(video.src, SITE)})`,
    post && `The post about it: [${post.title}](${link(markdownOf(post.url))})`,
    `Issues: ${issuesOf(project)}`,
  ].filter(Boolean);

  return `# ${name}

> ${description}

${facts.map((fact) => `- ${fact}`).join("\n")}

## What it is

${about.join("\n\n")}
${needs ? `\n## What you need\n\n${needs}\n` : ""}
## How it's built

${built.map((point) => `- ${point}`).join("\n")}

## Where to start reading

${project.startReading.map(({ path, why }) => `- [${path}](${fileIn(project, path)}): ${why}`).join("\n")}

${afterProject(project, post, origin)}
`;
}

/** For search engines (https://schema.org/SoftwareSourceCode). */
export function structuredData(project: Project, { release, post }: Latest, author: object) {
  const { name, description, repo, languages, app, video, pictures } = project;
  const url = new URL(pathOf(project), SITE).href;
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareSourceCode",
    name,
    description,
    url,
    ...(pictures && { image: new URL(pictures.cover.src, SITE).href }),
    codeRepository: repo,
    programmingLanguage: languages,
    license: licenseOf(project),
    author,
    ...(release && { version: release.version, dateModified: release.publishedAt }),
    ...(app && {
      targetProduct: {
        "@type": "SoftwareApplication",
        name,
        operatingSystem: app.requires,
        downloadUrl: downloadOf(project),
        ...(release && { softwareVersion: release.version }),
      },
    }),
    ...(video && {
      video: {
        "@type": "VideoObject",
        name: `${name} in ${video.seconds} seconds`,
        description: video.about,
        thumbnailUrl: new URL(posterOf(video.src), SITE).href,
        contentUrl: new URL(video.src, SITE).href,
        uploadDate: video.addedAt,
        duration: `PT${video.seconds}S`,
      },
    }),
    ...(post && {
      subjectOf: {
        "@type": "BlogPosting",
        headline: post.title,
        url: new URL(post.url, SITE).href,
      },
    }),
  };
}
