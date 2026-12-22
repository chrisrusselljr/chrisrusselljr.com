# chrisrusselljr.com

My personal site: a few static pages and a guestbook. Built with [Astro](https://astro.build) and
hosted on [Netlify](https://www.netlify.com).

[![The home page: a photo, a short introduction and a work history](docs/home.png)](https://www.chrisrusselljr.com)

## How it works

- **Pages** are plain HTML and CSS, built ahead of time. Only the guestbook uses JavaScript.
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

## Where things are

```
netlify/functions/                guestbook API: one function reads and deletes, one adds
netlify/lib/                      note storage and moderation
src/config.ts                     name, description and links
src/components/                   the email link, which copies the address
src/layouts/                      page shell and blog post layout
src/pages/                        one file per page, posts in blog/
src/styles/global.css             colors, type and form styles
tests/                            guestbook tests
```

## Run it

Needs Node 22.23 or later.

```sh
npm install
npm run dev      # pages only
npm test         # guestbook tests, against a local copy of Netlify Blobs
npm run check    # formatting and types
npm run build    # output in dist/
```

To run the guestbook locally too, use `npx netlify dev`.

## Settings

| Variable        | What it does                                         |
| --------------- | ---------------------------------------------------- |
| `GUESTBOOK_KEY` | Password for deleting notes at `/guestbook/manage/`. |

Set it in Netlify under **Project configuration > Environment variables**. A new value takes effect on
the next deploy.
