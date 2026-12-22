# chrisrusselljr.com

My personal site: a few static pages and a guestbook. Built with [Astro](https://astro.build) and
hosted on [Netlify](https://www.netlify.com).

[![The home page: a photo, a short introduction and a work history](docs/home.png)](https://www.chrisrusselljr.com)

## How it works

- **Pages** are plain HTML and CSS, built ahead of time. Only the guestbook uses JavaScript.
- **The guestbook** is one serverless function that keeps each note as a JSON entry in
  [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/). A guestbook has a
  handful of small notes and no queries, so it doesn't need a database to run or pay for.
- **New notes wait for approval.** A hidden form field, length limits and a rate limit keep most
  spam out before I read them.

```mermaid
flowchart LR
  visitor([Visitor]) -- leaves a note --> api[Guestbook function]
  api -- saves it --> pending[(Pending notes)]
  me([Chris]) -- approves it --> approved[(Approved notes)]
  pending --> approved
  approved -- shown on --> page[Guestbook page]
```

## Where things are

```
netlify/functions/guestbook.mts   guestbook API
src/config.ts                     name, description and links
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

| Variable        | What it does                                                                     |
| --------------- | -------------------------------------------------------------------------------- |
| `GUESTBOOK_KEY` | Password for `/guestbook/review/`. Until it is set, new notes can't be approved. |

Set it in Netlify under **Project configuration > Environment variables**. A new value takes effect on
the next deploy.
