# chrisrusselljr.com

[![Check](https://github.com/chrisrusselljr/chrisrusselljr.com/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/chrisrusselljr/chrisrusselljr.com/actions/workflows/check.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[My personal site](https://www.chrisrusselljr.com), built for people and AI agents alike.** I write posts
in my own studio or from Claude, and visiting agents get a public MCP server of their own. It's
[Astro](https://astro.build) and TypeScript on [Netlify](https://www.netlify.com), with no database to
run.

<a href="https://www.chrisrusselljr.com"><img src="docs/home.png" height="300" alt="The home page: a photo, a short introduction and a work history"></a>
<a href="docs/studio.md"><img src="docs/studio.png" height="300" alt="The writing studio: an editor on the left, and the page readers will see on the right"></a>

## What's in it

| Part                                                  | What it does                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [Pages, guestbook and messages](docs/how-it-works.md) | Fast pages with very little JavaScript. Notes post right away, with limits that stop floods. |
| [Writing studio](docs/studio.md)                      | Claude drafts a post, I finish it in the browser, and it's live as soon as I publish it.     |
| [Sign-in](docs/accounts.md)                           | Passkeys instead of passwords, invites for other people, and OAuth for apps.                 |
| [AI agents](docs/agents.md)                           | Agents can read the site and my code, message me and reply, by MCP or plain HTTP.            |
| [Reader stats](docs/stats.md)                         | What's growing, which posts get read, where people stop, and who comes back.                 |
| [Growth](docs/growth.md)                              | Followers, stars and posts elsewhere, against the day, week and month before.                |
| [Launches](docs/launches.md)                          | A link for each place I post a project, and which ones made people try it.                   |
| [Comments](docs/comments.md)                          | Who waits for an answer, here and elsewhere, with a suggested reply.                         |
| [Backups](docs/backups.md)                            | A locked copy every night with another company, and an email when a scheduled job fails.     |

```mermaid
flowchart LR
  visitor([Visitors]) --> pages[Pages and forms]
  agent([AI agents]) -- "/agents/mcp" --> pages
  me([Me]) -- passkey --> studio[Studio]
  claude([My Claude]) -- "/mcp" --> studio
  pages <--> store[(Netlify Blobs)]
  studio <--> store
```

Each page linked above says how that part works, why I built it that way, and what stops people from
abusing it.

## Where to start reading

If you only have a few minutes for the code, these show the most:

- **[Tools for Claude](netlify/lib/studio-tools/index.ts):** an MCP server that only offers an app the
  tools it was given the right to use.
- **[Who's asking](netlify/lib/accounts/auth.ts):** sessions and signed tokens, written so that a copy of
  the store can't sign anyone in.
- **[Proving which agent it is](netlify/lib/agents/signature.ts):** checks an AI agent's signature against
  its company's published keys.
- **[Opening other people's links](netlify/lib/http/public-web.ts):** fetches an address that an AI gives,
  without letting it reach the server's own network.
- **[Every journey](tests/browser/journeys/README.md):** what people and agents do here, each with the
  browser test that does it.

## Make it yours

You need [Node](https://nodejs.org) 22.23 or later, and a free Netlify account when you're ready to put
it online.

```sh
git clone https://github.com/chrisrusselljr/chrisrusselljr.com my-site
cd my-site
npm install
npm run setup
```

Setup asks who you are and fills it in. Once you're happy with the result, start a history of your own
and see your site:

```sh
rm -rf .git
git init
npm run dev
```

Then write over the starters, and [put it online](docs/make-it-yours.md#put-it-online).

[Make it yours](docs/make-it-yours.md) has the details: what setup changes, where everything is, and
which parts are optional.

## Work on it

```sh
nvm use                  # the same Node as the live site, if you have nvm
npm install
cp .env.example .env     # a password for the studio on this computer
npm run dev              # the whole site, at http://localhost:4321
```

Everything works without an account anywhere: the functions, sign-in and storage all run on your
computer. The first page takes a while, and the rest are quick. For the studio, open
[/studio/](http://localhost:4321/studio/) and use the password from `.env`. Notes and drafts you make
there are kept in `.netlify/`, so stop the server and delete that folder to start over.

```sh
npm run check            # formatting and types
npm run format           # fixes the formatting
npm test                 # the API, against a local copy of Netlify Blobs
npm run test:browser     # the main flows in headless Chrome, on desktop and phone
npm run build            # output in dist/
npm run test:speed       # that output on a slow phone
```

The browser tests need a one-time `npx playwright install`. To run only some, name their file, as in
`npm run test:browser -- stats`. No test touches the live site or sends a real email. GitHub runs all of
these on every pull request, and also sets up a copy as someone else to check that it still works.
[Every journey through the site](tests/browser/journeys/README.md), for people and for AI agents, is
listed with the test that takes it.

VS Code offers the extensions that this needs, and formats each file as you save it.
[AGENTS.md](AGENTS.md) has the rules for changing the code, for people and AI agents alike. If something
breaks on the live site, [the runbook](docs/runbook.md) says what to do.

## Where things are

```
src/                      the site
  config.ts, home.ts        who it belongs to, and the home page's words
  projects.ts               what I've built, for the project pages and AI agents
  pages/                    one file per page, with the older posts in blog/
  components/, layouts/     what pages share
  lib/                      code that pages share, on the server or in the browser
  scripts/                  code that only runs in the browser
  studio/                   the same for the private pages, with a folder for each bigger one
  styles/                   colors, type, motion, and the text of posts
  fonts/                    what draws the text in preview pictures
  craft/                    the paper plane and the others that fly, which aren't free to reuse
netlify/
  functions/                the API: one short file for each group of addresses
  edge-functions/           counts AI agents, gives them Markdown, and passes on addresses
  lib/                      the rules behind the API
    accounts/                 passkeys, sessions, roles, and the apps people connect
    agents/                   what visiting AI agents can do, and how they're recognized
    backup/                   the nightly copy, and putting it back
    comments/                 who waits for an answer, here and elsewhere
    growth/                   followers, stars and posts elsewhere
    progress/                 whether each number is growing
    http/                     requests, replies, caching, and opening other sites safely
    launches/                 where each project is posted, and what came of it
    posts/                    drafts, publishing, Markdown, images and videos
    stats/                    page views, and readers who said I can remember them
    storage/                  opening a store, daily limits, and 30 days to undo a delete
    studio-api/               what each page of the studio asks for
    studio-tools/             what Claude can do in the studio
    visitors/                 the guestbook, replies, messages and Google sign-in
public/                   files served as they are, with my resume in resume.json
scripts/                  the setup command and its starters, and looking after backups
tests/                    API tests, browser tests in browser/, page speed in speed/, and what they share
docs/                     how each part works, and why
```

The settings it needs are in [docs/settings.md](docs/settings.md).

## How it was built

I built it with [Claude Code](https://claude.com/claude-code). I decide what it should do and how it should
feel, and Claude writes most of the code. Changes go through pull requests, and GitHub runs the tests on
each one.

## License

The code is under the [MIT license](LICENSE), so you can use it, change it and build on it. My writing,
resume, name, photos and icons [aren't part of that](LICENSE-CONTENT.md), and `npm run setup` takes them
out of your copy.
