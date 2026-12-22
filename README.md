# chrisrusselljr.com

My personal site: a few pages, a blog I can write from Claude, and a guestbook. Built with [Astro](https://astro.build) and
hosted on [Netlify](https://www.netlify.com).

[![The home page: a photo, a short introduction and a work history](docs/home.png)](https://www.chrisrusselljr.com)

## How it works

- **Pages** are plain HTML and CSS. Most are built ahead of time. The ones that list or show new posts
  are made on request and then cached. They use very little
  JavaScript: the guestbook, the studio, the email link and the visit counter.
- **The guestbook** is two small serverless functions that keep each note as a JSON entry in
  [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/). A guestbook has a
  handful of small notes and no queries, so it doesn't need a database to run or pay for.
- **Notes post right away.** There's no sign-in and nothing for me to approve. Each note goes through
  a few checks first, and I can delete one later if I need to.

```mermaid
flowchart LR
  visitor([Visitor]) -- signs --> rate{Too many tries?}
  rate -- no --> checks{Link, profanity<br/>or bot?}
  checks -- no --> notes[(Notes)]
  notes -- shown on --> page[Guestbook page]
  rate -- yes --> stop[Not posted]
  checks -- yes --> stop
  me([Chris]) -. can delete .-> notes
```

| Risk           | What stops it                                                                  |
| -------------- | ------------------------------------------------------------------------------ |
| Spam           | No links or email addresses, and a hidden field that only bots fill in         |
| Profanity      | A word filter that sees through swaps like `$` for `s` and spaced-out letters  |
| Flooding       | Five tries per visitor every three minutes, and 50 notes a day across everyone |
| Code injection | Notes are only ever shown as plain text                                        |
| Tampering      | Deleting needs a password, which is checked on the server                      |

## The writing studio

I write posts at `/studio/`, or from Claude, and they show up as soon as I publish them. Nothing needs
to be rebuilt.

```mermaid
flowchart LR
  me([Chris]) -- signs in --> studio[Studio]
  claude([Claude]) -- "/mcp" --> drafts
  studio --> drafts[(Drafts<br/>private)]
  drafts -- publish --> published[(Published)]
  published --> blog[Blog, RSS and sitemap]
```

- **The editor** is [Tiptap](https://tiptap.dev): rich text on screen, plain Markdown underneath.
- **Drafts** are kept in Netlify Blobs, not in this repository. Public pages can only read the
  published copies, so an unfinished post or its pictures can't leak.
- **Claude** connects through an [MCP](https://modelcontextprotocol.io) server on the site. It can write
  drafts, read the guestbook and visitor numbers and, if I allow it when connecting, publish posts and delete notes. It
  can't delete drafts.
- **Why not a ready-made CMS?** The ones that save to Git would put drafts in this public repository.
  The hosted ones, and [EmDash](https://github.com/emdash-cms/emdash), need a database or an account
  that a one-person blog doesn't.

| Risk                    | What stops it                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------ |
| Guessing the password   | The site refuses to use one shorter than 20 characters                               |
| Another site posing     | Sign-in is a cookie that scripts can't read, and writes must come from this site     |
| A stranger's app        | Only Claude's own addresses can connect, and a sign-in code works once, for a minute |
| A lost or leaked token  | Disconnecting Claude works right away, and a new password signs everyone out         |
| Code hidden in a post   | HTML in posts is dropped, and links that run code are removed                        |
| Overwriting newer edits | Every save names the version it started from, and is refused if there's a newer one  |

## Who's reading

I can see which posts get read, how far people get and where they slow down, at `/studio/stats/` or by
asking Claude. It works without cookies or knowing who anyone is.

```mermaid
flowchart LR
  person([Reader]) -- "about 1 KB of script" --> views[(Page views)]
  agent([AI agent]) -- edge function --> requests[(Agent requests)]
  views -- nightly --> totals[(Daily totals)]
  requests -- nightly --> totals
  totals --> page[Stats page]
  totals --> claude([Claude])
```

- **Each page view stands alone.** It has a random id that lasts until the page closes, so nothing links
  one visit to another. That means visits can be counted, but not unique people.
- **Reading is time, not scrolling.** Someone who jumps to the end hasn't finished. Words only count as
  read if there was time to read them, at up to 450 words a minute.
- **Old views are deleted.** Finished days are added up and only the totals are kept.
- **Anyone can say no** at `/privacy/`, or with their browser's Global Privacy Control or Do Not Track.
- **Why not a ready-made tool?** The free ones either can't show where people slow down or don't let
  Claude read the numbers.

To count something that isn't a link, give it a `data-count="short-name"` attribute. To name the place a
link was shared, end it with `?utm_source=linkedin`.

## Where things are

```
netlify/functions/                the guestbook, the studio, and Claude's connection
netlify/edge-functions/           counts visits by AI agents
netlify/lib/                      storage, sign-in, stats, and the rules for notes and posts
src/config.ts                     name, description and links
src/components/                   the email link, which copies the address
src/layouts/                      page shell, and how a post looks
src/pages/                        one file per page, with the 2021 posts in blog/
src/studio/                       the editor, which runs in the browser
src/styles/                       colors, type, and the text of posts
tests/                            guestbook, studio and stats tests
```

## Run it

Needs Node 22.23 or later.

```sh
npm install
npm run dev      # pages only
npm test         # against a local copy of Netlify Blobs
npm run check    # formatting and types
npm run build    # output in dist/
```

To run the guestbook and the studio locally too, use `npx netlify dev`. If you've run a build, delete
`.netlify/v1` first, or the built pages answer in place of the functions.

## Settings

| Variable        | What it does                                                          |
| --------------- | --------------------------------------------------------------------- |
| `GUESTBOOK_KEY` | My password, for the studio and the guestbook. 20 characters or more. |

Set it in Netlify under **Project configuration > Environment variables**. A new value takes effect on
the next deploy.
