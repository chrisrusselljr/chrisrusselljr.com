/**
 * Turns a copy of this site into someone else's: `npm run setup`.
 *
 * It asks who you are, fills that in, and swaps my words, resume, posts and pictures for starters to
 * write over. It runs once and then deletes itself. Nothing is sent anywhere.
 *
 * Every answer can also be given up front, such as `npm run setup -- --name "Ada Lovelace"`.
 */
import { execFileSync } from "node:child_process";
import { cpSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { drawPictures } from "./pictures.ts";

const STARTER = "scripts/starter";
const root = join(import.meta.dirname, "..");
process.chdir(root);

const isAddress = (text: string) => URL.canParse(text) && /^https?:\/\/[^/]+\.[^/]+/.test(text);
const withHttps = (text: string) => (/^https?:\/\//.test(text) ? text : `https://${text}`);

interface Question {
  ask: string;
  /** Used when the answer is left blank. */
  or?: (answers: Record<string, string>) => string;
  tidy?: (text: string) => string;
  isRight?: (text: string) => boolean;
}

const QUESTIONS: Record<string, Question> = {
  name: { ask: "Your full name" },
  "first-name": { ask: "What the site should call you", or: ({ name }) => name.split(" ")[0] },
  site: {
    ask: "Your site's address, such as www.example.com or my-site.netlify.app",
    tidy: (text) => `https://${new URL(withHttps(text)).host}`,
    isRight: (text) => isAddress(withHttps(text)),
  },
  email: {
    ask: "Your email, which the site shows",
    isRight: (text) => /^\S+@\S+\.\S+$/.test(text),
  },
  job: { ask: "Your job title, such as Software engineer" },
  company: { ask: "Where you work" },
  "company-site": {
    ask: "Its website",
    tidy: (text) => new URL(withHttps(text)).href,
    isRight: (text) => isAddress(withHttps(text)),
  },
  linkedin: {
    ask: "The address of your LinkedIn profile",
    tidy: withHttps,
    isRight: (text) => isAddress(withHttps(text)),
  },
  x: {
    ask: "The address of your X profile, or nothing if you don't have one",
    tidy: (text) => text && withHttps(text),
    isRight: (text) => !text || isAddress(withHttps(text)),
  },
  github: {
    ask: "The address of your GitHub profile",
    tidy: (text) => withHttps(text).replace(/\/+$/, ""), // what's after the last slash is the name
    isRight: (text) => isAddress(withHttps(text)),
  },
};

/** Everything here can be undone with Git, as long as nothing was waiting to be committed. */
function stopIfUnsaved() {
  let waiting = "";
  try {
    waiting = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8", stdio: "pipe" });
  } catch {
    return; // Not a Git repository, such as a downloaded ZIP file.
  }
  if (waiting) stop("Commit or undo your changes first, so that you can go back if you need to.");
}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

async function askAll() {
  const options = Object.fromEntries(
    Object.keys(QUESTIONS).map((key) => [key, { type: "string" as const }]),
  );
  const { values: given } = parseArgs({ options });
  const answers: Record<string, string> = {};
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  // Without this, the script would end quietly when nobody is there to answer.
  terminal.on("close", () => {
    if (Object.keys(answers).length < Object.keys(QUESTIONS).length) stop("\nNothing was changed.");
  });

  for (const [key, { ask, or, tidy = String, isRight = Boolean }] of Object.entries(QUESTIONS)) {
    const fallback = or?.(answers);
    let answer = given[key] as string | undefined;
    if (answer !== undefined && !isRight(answer.trim())) stop(`--${key} doesn't look right.`);
    while (answer === undefined || !isRight(answer.trim())) {
      if (answer !== undefined) console.log("That doesn't look right. Please try again.");
      answer = (await terminal.question(`${ask}${fallback ? ` (${fallback})` : ""}: `)) || fallback;
      answer ??= "";
    }
    answers[key] = tidy(answer.trim());
  }
  terminal.close();
  return answers;
}

/** Replaces the value of a constant, and fails loudly if it's been renamed or removed. */
function setConstant(source: string, name: string, value: unknown) {
  const pattern = new RegExp(`(export const ${name}(?:: string)? =)[^]*?;\\n`);
  if (!pattern.test(source)) throw new Error(`There's no ${name} in src/config.ts.`);
  return source.replace(pattern, (_, start) => `${start} ${JSON.stringify(value)};\n`);
}

function writeConfig(answers: Record<string, string>) {
  const { name, job, company } = answers;
  const work = `${job} at ${company}.`;
  const shortName = name.replace(/,?\s+(jr|sr|ii|iii|iv)\.?$/i, "");
  const [first, ...others] = shortName.split(/\s+/);
  const values = {
    SITE: answers.site,
    NAME: name,
    OWNER: answers["first-name"],
    ALSO_KNOWN_AS: shortName,
    FIRST_NAMES: [...new Set([first, answers["first-name"]])],
    LAST_NAME: others.at(-1) ?? "",
    JOB: { title: job, company, url: answers["company-site"] },
    EMAIL: answers.email,
    LINKEDIN: answers.linkedin,
    X: answers.x,
    GITHUB: answers.github,
    INDEXNOW_KEY: crypto.randomUUID(),
    TAGLINE: job,
    DESCRIPTION: `${work} This is my site, with my resume and writing.`,
    SUMMARY: `${work} Read about my work, see my resume, and get in touch.`,
    TOPICS: [job],
    BLOG_TITLE: "Notes on work and what I’m learning",
    BLOG_DESCRIPTION: `Notes on work and what I’m learning, by ${name.replace(/\.$/, "")}.`,
    PROJECTS_DESCRIPTION: "What I’ve built, with the code and how each project is made.",
    MESSAGE_DESCRIPTION:
      "Send me a message about work, or anything else. It goes straight to my inbox.",
    RESUME_TITLE: "Resume",
    RESUME_DESCRIPTION: `${work} What I’ve worked on, role by role, and what I know.`,
  };
  let config = readFileSync("src/config.ts", "utf8");
  for (const [key, value] of Object.entries(values)) config = setConstant(config, key, value);
  writeFileSync("src/config.ts", config);
}

/** Copies a starter file, with the answers filled in. JSON's escapes also suit text in quotes. */
function copyStarter(from: string, to: string, answers: Record<string, string>) {
  const isCode = /\.(ts|json)$/.test(from);
  const text = readFileSync(join(STARTER, from), "utf8").replace(/\{\{([\w-]+)\}\}/g, (_, key) => {
    if (!(key in answers)) throw new Error(`${from} asks for ${key}, which isn't an answer.`);
    return isCode ? JSON.stringify(answers[key]).slice(1, -1) : answers[key];
  });
  writeFileSync(to, text);
}

function removeProfile(network: string) {
  const resume = JSON.parse(readFileSync("public/resume.json", "utf8"));
  const { basics } = resume;
  basics.profiles = basics.profiles.filter((profile: { network: string }) => {
    return profile.network !== network;
  });
  writeFileSync("public/resume.json", JSON.stringify(resume));
}

function replacePosts(answers: Record<string, string>) {
  for (const file of globSync("src/pages/blog/*.md")) rmSync(file);
  const posts = globSync("*.md", { cwd: join(STARTER, "posts") }).sort();
  const titles: Record<string, string> = {};
  for (const file of posts) {
    copyStarter(join("posts", file), join("src/pages/blog", file), answers);
    const text = readFileSync(join("src/pages/blog", file), "utf8");
    titles[file.replace(/\.md$/, "")] = JSON.parse(text.match(/^title: (".*")$/m)![1]);
  }
  const source = readFileSync("src/file-posts.ts", "utf8");
  const list = JSON.stringify(titles, null, 2);
  writeFileSync(
    "src/file-posts.ts",
    source.replace(/= \{[^]*\};\n$/, () => `= ${list};\n`),
  );
}

function renamePackage(name: string) {
  for (const file of ["package.json", "package-lock.json"]) {
    const data = JSON.parse(readFileSync(file, "utf8"));
    data.name = name;
    if (data.packages) data.packages[""].name = name;
    if (data.scripts) delete data.scripts.setup;
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  }
}

stopIfUnsaved();
const answers = await askAll();
const today = new Date();
answers.today = today.toLocaleDateString("en-US", { dateStyle: "long" });
answers["today-iso"] = today.toISOString().slice(0, 10);
answers.year = String(today.getFullYear());
answers["year-month"] = answers["today-iso"].slice(0, 7);

writeConfig(answers);
replacePosts(answers);
copyStarter("home.ts", "src/home.ts", answers);
copyStarter("projects.ts", "src/projects.ts", answers);
copyStarter("resume.json", "public/resume.json", answers);
if (!answers.x) removeProfile("X");
copyStarter("README.md", "README.md", answers);
// The drawings keep their names, because the pages ask for them by name.
cpSync(join(STARTER, "craft"), "src/craft", { recursive: true });
rmSync("public/images", { recursive: true });
mkdirSync("public/images");
drawPictures(answers.name, `${answers.job} at ${answers.company}`);
renamePackage(new URL(answers.site).hostname.replace(/^www\./, ""));

// What only makes sense in the original. The code's own license has to stay.
for (const path of [
  "docs",
  "LICENSE-CONTENT.md",
  "SECURITY.md",
  ".github/workflows/copy.yml",
  ".github/workflows/watch.yml", // would open an issue every time, until the copy is online
  "scripts/check-jobs.ts",
  "scripts/pictures.ts",
  "scripts/setup.ts",
  STARTER,
]) {
  rmSync(path, { recursive: true, force: true });
}
execFileSync(
  process.execPath,
  [
    "node_modules/prettier/bin/prettier.cjs",
    "--write",
    "--log-level=warn",
    "src",
    "public",
    "*.md",
    "package*.json",
  ],
  { stdio: "inherit" },
);

console.log(`
Done. This is your site now, with starters to write over:

  src/home.ts              the home page's words
  src/projects.ts          an example project
  public/resume.json       your resume
  public/images/           your photo, and the picture for link previews
  src/pages/blog/          three example posts
  src/config.ts            your name, address and links

See it with "npm run dev". README.md says how to put it online.
`);
