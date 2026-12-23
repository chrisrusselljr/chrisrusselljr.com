/** What agents and search engines read: posts away from the site, and when pages changed. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findEmbedded, makePortable } from "../netlify/lib/posts/embedded.ts";
import resume from "../public/resume.json" with { type: "json" };
import { GITHUB, LINKEDIN, X } from "../src/config.ts";
import { lastChanged } from "../src/lib/last-changed.ts";

const SITE = "https://site.test";
const ID = "f979bfde-fe9a-4363-b93f-d3d4f6dfd33c";
const VIDEO = `/media/${ID}-1920x1080.mp4`;
const PICTURE = `/media/${ID}-2000x1429.webp`;

test("a post read elsewhere has full addresses, and calls a video a video", () => {
  const cases = [
    [`![A tour](${VIDEO} "No sound.")`, `[Video: A tour](${SITE}${VIDEO} "No sound.")`],
    [`![A \\[odd\\] one](${VIDEO})`, `[Video: A \\[odd\\] one](${SITE}${VIDEO})`],
    [`![A chart](${PICTURE})`, `![A chart](${SITE}${PICTURE})`],
    [`![/x.png](/x.png "/x.png")`, `![/x.png](${SITE}/x.png "/x.png")`],
    ["![Elsewhere](https://other.test/a.png)", "![Elsewhere](https://other.test/a.png)"],
    [`Write \`![A tour](${VIDEO})\``, `Write \`![A tour](${VIDEO})\``],
  ];
  for (const [written, portable] of cases) assert.equal(makePortable(written, SITE), portable);

  const all = cases.map(([written]) => written).join("\n\n");
  const expected = cases.map(([, portable]) => portable).join("\n\n");
  assert.equal(makePortable(all, SITE), expected);
  assert.equal(makePortable("# Só text ✓\n", SITE), "# Só text ✓\n");
});

test("a post's videos are told from its pictures", () => {
  const [video, picture] = findEmbedded(
    `![A tour](${VIDEO} "No sound.")\n\n![A chart](${PICTURE})`,
  );
  assert.deepEqual(
    [video.isVideo, video.src, video.description, video.caption],
    [true, VIDEO, "A tour", "No sound."],
  );
  assert.deepEqual([picture.isVideo, picture.caption], [false, undefined]);
});

test("the resume lists the same profiles as the site", () => {
  const listed = resume.basics.profiles.map(({ url }) => url);
  for (const profile of [LINKEDIN, GITHUB, X].filter(Boolean)) assert.ok(listed.includes(profile));
});

test("a page's date is its last commit's, and a copy without history has none", async () => {
  const folder = await mkdtemp(join(tmpdir(), "history-"));
  const git = (day: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.test", ...args], {
      cwd: folder,
      stdio: "pipe",
      env: { ...process.env, GIT_COMMITTER_DATE: `${day}T12:00:00Z` },
    });
  const save = async (file: string, day: string) => {
    await writeFile(join(folder, file), day);
    git(day, "add", ".");
    git(day, "commit", "--no-gpg-sign", "-m", "Change");
  };
  try {
    assert.equal(lastChanged("/", folder), undefined, "not a repository");
    git("2026-01-01", "init");
    await mkdir(join(folder, "src/pages/guestbook"), { recursive: true });
    await save("src/pages/index.astro", "2026-01-01");
    await save("src/pages/guestbook/index.astro", "2026-01-02");
    await save("src/pages/message.astro", "2026-01-03");
    await save("src/home.ts", "2026-01-04");
    await save("src/other.ts", "2026-01-05");

    const day = (path: string, from = folder) => lastChanged(path, from)?.slice(0, 10);
    assert.equal(day("/"), "2026-01-04");
    assert.equal(day("/guestbook/"), "2026-01-02");
    assert.equal(day("/message/"), "2026-01-03");
    assert.equal(day("/no-such-page/"), undefined);

    git("2026-01-05", "clone", "--depth", "1", `file://${folder}`, "shallow");
    assert.equal(day("/", join(folder, "shallow")), undefined);
  } finally {
    await rm(folder, { recursive: true });
  }
});
