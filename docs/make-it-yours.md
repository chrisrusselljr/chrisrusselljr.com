# Make it yours

Start with [the commands in the README](../README.md#make-it-yours). This page has the rest.

## What setup does

It asks for your name, your site's address, email, job, employer, LinkedIn, X and GitHub. Then it:

- fills those in everywhere the site uses them
- replaces my words, projects, resume and posts with short starters
- swaps the five drawings beside my career for simple ones
- draws icons, a stand-in photo and a link preview from your initials and name
- writes a README for your site
- deletes itself, these docs, and everything else that only makes sense here

Nothing is sent anywhere, and it won't start if you have changes that aren't committed. To undo it, run
`git restore . && git clean -fd` before you delete `.git`.

To skip the questions, give the answers up front:

```sh
npm run setup -- --name "Ada Lovelace" --first-name Ada --site www.example.com \
  --email ada@example.com --job "Software engineer" --company "Analytical Engines" \
  --company-site example.org --linkedin linkedin.com/in/example --x x.com/example \
  --github github.com/example
```

## What to change next

| What                                         | Where                     |
| -------------------------------------------- | ------------------------- |
| Words and photo on the home page             | `src/home.ts`             |
| Projects                                     | `src/projects.ts`         |
| Resume                                       | `public/resume.json`      |
| Photo, and the picture for link previews     | `public/images/`          |
| Icons                                        | `public/`                 |
| Name, address, links and search descriptions | `src/config.ts`           |
| Colors and type                              | `src/styles/global.css`   |
| What the site promises about privacy         | `src/pages/privacy.astro` |

The resume is in the [JSON Resume](https://jsonresume.org) format, and both people and AI agents read
it, so leave out anything you wouldn't publish.

The three example posts are files in `src/pages/blog/`, and `src/file-posts.ts` lists them. The tests
open them, so keep three there if you want to run the tests. New posts are easier to write in the studio.

## Put it online

1. Commit your copy, and push it to a GitHub repository of your own.
2. In Netlify, choose **Add new project > Import an existing project** and pick the repository. The build
   settings are already in `netlify.toml`.
3. Under **Project configuration > Environment variables**, add `GUESTBOOK_KEY`: a long password that you
   make up, at least 12 characters. Then deploy again.
4. Check that `SITE` in `src/config.ts` is exactly the address people will use, whether that's your own
   domain or the `netlify.app` one. You can only sign in to the studio there.
5. Open `/studio/`, sign in with the password and add a passkey. Then you can turn the password off.

## On your own computer

`cp .env.example .env` gives you a password for the studio there. `npm run dev` reads that file, and
Netlify never sees it.

Uploading an image or a video always fails on a local copy, such as with "Use a JPEG, PNG, WebP or GIF
image". Netlify's local tools read every upload as text, which breaks the file. It works on the site.

## What's optional

- **Email.** Without `RESEND_API_KEY`, notes and replies still post, but you aren't told about them. Only
  the message form can't send. To turn email on, make a free [Resend](https://resend.com) account with the
  same address as `EMAIL` in `src/config.ts`, and give the key sending access only.
- **Signing in with Google.** Visitors can always type a name. To let them use their Google one instead,
  [set it up](google.md).
- **Growth numbers.** GitHub's followers and stars need nothing. Google Search and repository views each
  need [a key](growth.md#turn-on-the-optional-numbers).
- **Claude.** The studio works without it. To connect it, follow the steps at `/studio/account/`.
- **Backups.** Nothing is copied anywhere until you [turn them on](backups.md#turn-it-on). Setup removes the
  morning check on scheduled jobs, because it would fail until your site is online. To have it, bring back
  `.github/workflows/watch.yml` and `scripts/check-jobs.ts` from this repository afterwards.
- **Everything else** is in the [list of settings](settings.md).
- **AI agents.** They use the same pages and data as everyone else, so there's nothing to set up.

Storage comes with Netlify and belongs to your project. A copy never shares notes, posts, sign-ins or
numbers with my site.
