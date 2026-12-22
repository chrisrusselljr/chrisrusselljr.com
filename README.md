# chrisrusselljr.com

My personal site: a few static pages and a guestbook. Built with [Astro](https://astro.build) and
hosted on [Netlify](https://www.netlify.com).

[![The home page: a photo, a short introduction and a work history](docs/home.png)](https://www.chrisrusselljr.com)

## How it works

- **Pages** are plain HTML and CSS, built ahead of time. Only the forms use JavaScript.
- **The guestbook** keeps each note as a JSON entry in
  [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/). A guestbook has a
  handful of small notes and no queries, so it doesn't need a database to run or pay for.
- **Notes post right away.** There's no account to make and nothing for me to approve. I get an email
  about each one, and when I'm signed in the guestbook shows me a Delete button.
- **Messages** come to my inbox through [Resend](https://resend.com) and aren't kept on the site.

- **AI agents** get a [short guide](https://www.chrisrusselljr.com/llms.txt), my
  [resume as JSON](https://www.chrisrusselljr.com/resume.json) and a public MCP server at
  `/agents/mcp`, where they can read the resume or send me a message.

```mermaid
flowchart LR
  visitor([Visitor]) -- note or message --> limits{Too many?}
  limits -- no --> checks{Looks right?}
  checks -- note --> notes[(Notes)] --> page[Guestbook page]
  checks -- note or message --> inbox[My inbox]
  limits -- yes --> stop[Turned away]
  checks -- no --> stop
```

| Risk            | What stops it                                                                           |
| --------------- | --------------------------------------------------------------------------------------- |
| Spam            | A hidden field that only bots fill in, and no links or email addresses in notes         |
| Profanity       | A word filter for notes that sees through swaps like `$` for `s` and spaced-out letters |
| Flooding        | Five tries per visitor every three minutes, 50 notes and 30 messages a day in total     |
| Agent flooding  | At most 10 of the day's messages can come from agents, so people can always reach me    |
| Code injection  | Notes are only ever shown as plain text                                                 |
| Email abuse     | Email only ever goes to me, whatever a visitor sends                                    |
| Stolen sign-ins | A signed cookie that scripts can't read, and deletes only work from this site's pages   |

## Where things are

```
netlify/functions/                the API: read and delete notes, take notes and messages, sign in
netlify/lib/                      the rules behind it: checks, storage, email and sign-in
netlify/edge-functions/           gives agents the home page as Markdown when they ask for it
public/resume.json                my resume, which the agent guide and MCP server also use
src/agents.ts                     where agents find things
src/config.ts                     name, description and links
src/components/                   small pieces shared by pages, such as the pop-up message
src/layouts/                      page shell and blog post layout
src/pages/                        one file per page, posts in blog/
src/styles/global.css             colors, type and form styles
tests/                            guestbook, message, sign-in and agent tests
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

To run the guestbook locally too, use `npx netlify dev`.

## Settings

| Variable         | What it does                                                                     |
| ---------------- | -------------------------------------------------------------------------------- |
| `GUESTBOOK_KEY`  | My password, at `/guestbook/manage/`. It needs at least 20 characters.           |
| `RESEND_API_KEY` | Lets the site email me. Without it, notes still post but messages can't be sent. |

Set them in Netlify under **Project configuration > Environment variables**. New values take effect on
the next deploy.
