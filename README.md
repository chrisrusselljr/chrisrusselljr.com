# chrisrusselljr.com

My personal site: a few pages, a blog I can write from Claude, a guestbook, and a public MCP server for
AI agents. Built with [Astro](https://astro.build) and TypeScript, and hosted on
[Netlify](https://www.netlify.com). There's no database to run.

<a href="https://www.chrisrusselljr.com"><img src="docs/home.png" width="520" alt="The home page: a photo, a short introduction and a work history"></a>

**You're welcome to use it for your own site.** One command swaps my details for yours: see
[Make it yours](#make-it-yours).

## What's in it

| Part                                                  | What it does                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [Pages, guestbook and messages](docs/how-it-works.md) | Fast pages with very little JavaScript. Notes post right away, with limits that stop floods. |
| [Writing studio](docs/studio.md)                      | Claude drafts a post, I finish it in the browser, and it's live as soon as I publish it.     |
| [Sign-in](docs/accounts.md)                           | Passkeys instead of passwords, invites for other people, and OAuth for apps.                 |
| [AI agents](docs/agents.md)                           | Agents can read the site, message me and reply to posts, by MCP or plain HTTP.               |
| [Reader stats](docs/stats.md)                         | Which posts get read, where people stop, and who comes back, if they said yes to that.       |
| [Growth](docs/growth.md)                              | Followers, stars, posts elsewhere, people and AI agents, day by day.                         |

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
npm run dev            # the whole site, with local storage
npm run check          # formatting and types
npm test               # the API, against a local copy of Netlify Blobs
npm run test:browser   # the main flows in headless Chrome, on desktop and phone
npm run build          # output in dist/
npm run test:speed     # that output on a slow phone
```

The browser tests need a one-time `npx playwright install`. No test touches the live site or sends a
real email. GitHub runs all of these on every pull request, and also sets up a copy as someone else to
check that it still works. [Every journey through the site](tests/browser/journeys/README.md), for
people and for AI agents, is listed with the test that takes it.

Uploading an image always fails on a local copy, with "Use a JPEG, PNG, WebP or GIF image". Netlify's
local tools read every upload as text, which breaks the file. It works on the site.

## Where things are

```
src/config.ts             who the site belongs to
src/home.ts               the home page's words
src/pages/                one file per page, with the older posts in blog/
src/components/, layouts/ what pages share
src/craft/                the paper plane and the others that fly, which aren't free to reuse
src/studio/               the editor and its preview, which run in the browser
src/styles/               colors, type, and the text of posts
netlify/functions/        the API: one file per address
netlify/lib/              the rules behind it: checks, storage, email, accounts, posts and stats
netlify/edge-functions/   counts visits by AI agents, and gives them Markdown
public/resume.json        my resume, for the page and for AI agents
scripts/                  the setup command, and the starters it puts in place
tests/                    server tests, browser tests in browser/, and page speed in speed/
```

## Settings

| Variable                | What it does                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------ |
| `GUESTBOOK_KEY`         | My password, until I turn it off. It also signs what apps use, so keep it set. At least 12 characters. |
| `RESEND_API_KEY`        | Lets the site email me. Without it, notes still post but messages can't be sent.                       |
| `GOOGLE_SIGN_IN_ID`     | The client's ID from Google. Without it and the secret, nobody is offered a Google sign-in.            |
| `GOOGLE_SIGN_IN_SECRET` | That client's secret.                                                                                  |
| `GOOGLE_SEARCH_KEY`     | A service account's JSON key, to read how often Google shows the site. Optional.                       |
| `ZERNIO_API_KEY`        | Reads my LinkedIn followers and impressions, once I've connected LinkedIn. Optional.                   |
| `X_API_TOKEN`           | Reads my X followers and posts, once a day, for a few cents. Optional.                                 |
| `GITHUB_STATS_TOKEN`    | A token that can read my repositories' views and clones. Stars and followers work without it.          |

Set them in Netlify under **Project configuration > Environment variables**. New values take effect on
the next deploy.

The [Resend](https://resend.com) account must use the address in `src/config.ts`, because its free
sender can [only write to the account's owner](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain).
Give the key sending access only.

## License

The code is under the [MIT license](LICENSE), so you can use it, change it and build on it. My writing,
resume, name, photos and icons [aren't part of that](LICENSE-CONTENT.md), and `npm run setup` takes them
out of your copy.
