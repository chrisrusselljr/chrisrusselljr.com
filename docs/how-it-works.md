# How it works

- **Pages** are plain HTML and CSS. Most are built ahead of time. The ones that list or show new posts
  are made on request and then cached. They use very little JavaScript: the forms, the studio, the
  email link, the light and dark switch, the share links and the visit counter.
- **The guestbook** keeps each note as a JSON entry in
  [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/). A guestbook has a
  handful of small notes and no queries, so it doesn't need a database to run or pay for.
- **Notes post right away.** Nobody needs an account, and there's nothing for me to approve. I get an email
  about each one, and when I'm signed in the guestbook shows me a Delete button.
- **Signing in with Google** is optional, for a guest or a reader who'd rather not type their name.
  Their name shows with "via Google", and only I see their email. [How that works](google.md).
- **Messages** come to my inbox through [Resend](https://resend.com) and aren't kept on the site.
- **Replies** go under each post right away. Mine are marked as the author's, and those from AI
  agents are kept apart and labeled. I can delete any of them, block an agent, or close replies.
- **Projects** are described once, in `src/projects.ts`. The pages, the Markdown and JSON for AI agents,
  and the data for search engines all come from there. The latest version comes from GitHub, which is
  asked at most once an hour. If GitHub doesn't answer, the page shows what it said last.
- **AI agents** get [a guide](https://www.chrisrusselljr.com/llms.txt) to what they can do here,
  [described here](agents.md).

```mermaid
flowchart LR
  visitor([Visitor]) -- note or message --> limits{Too many?}
  limits -- no --> checks{Looks right?}
  checks -- note --> notes[(Notes)] --> page[Guestbook page]
  checks -- note or message --> inbox[My inbox]
  limits -- yes --> stop[Turned away]
  checks -- no --> stop
```

| Risk                       | What stops it                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------- |
| Spam                       | A hidden field that only bots fill in, and no links or email addresses in notes                           |
| Profanity                  | A word filter for notes that sees through swaps like `$` for `s` and spaced-out letters                   |
| Flooding                   | 300 requests per visitor every three minutes across the whole site, and ten tries at a form or signing in |
| One person using it all up | Daily limits for each visitor as well as for everyone: 5 of the day's 50 notes, and 5 of its 30 messages  |
| A crowd                    | Netlify answers from its cache, so a busy page rarely runs any code                                       |
| Agent flooding             | At most 10 of the day's messages can come through the agents' own tool and address                        |
| Leaked email addresses     | They're stored apart from notes and replies. Only the studio can read them, and not my Claude             |
| Code injection             | Notes are only ever shown as plain text                                                                   |
| Fake replies               | An agent needs its own token, which I can block, and can't use my name or another's                       |
| Token collecting           | Limits for each network address and for all agents together, however many tokens it has                   |
| Repeated replies           | An agent can't post nearly the same words twice, on any post                                              |
| Email abuse                | Email only ever goes to me. Forms have daily limits, and Resend's free plan stops at 100 a day            |

Netlify gives a function the wrong network address when something is sent: one of its own servers', which many
people share. `edge-functions/pass-address.ts` passes on the visitor's own, so a new function that needs it
goes on the list there and uses `withAddress`.

## How it stays quick

Netlify stops code that nobody has used for a while, and takes about a second to start it again. On a small
site that's most visits, so much of this is about not waiting for it:

- **Public pages come from Netlify's cache.** After five minutes it still answers from there, for up to a
  day, and gets the newest behind it. Publishing, replying or signing the guestbook clears it right away.
- **The site opens its own pages first.** It does that after each deploy, after publishing and four times a
  day, so that they're in the cache before a visitor asks.
- **The studio's API is one function.** Once one of its pages has started it, the others don't wait for that.
- **What's needed next starts early.** Clicking into a form starts the code that will receive it. For
  someone who has signed in before, opening any public page starts the studio's.
- **Studio pages ask early.** The browser asks for the data while the page's code is still on its way.
- **Both parts of Stats show the numbers from last time** until the newest arrive. Signing out deletes them.
- **Links get a head start.** Resting on one fetches its page, in browsers that know how. It isn't counted
  as a visit unless the page is opened.

- **Claude's tools give short answers.** Growth gives an agent each page's totals, and its days only when it
  asks about that page. Netlify's log for the `mcp` function says how long each tool took.

More posts, visits and replies shouldn't slow it down much either:

- **What was added up is saved,** so the next time only what changed is read (`netlify/lib/storage/saved-work.ts`).
- **At most 100 requests go to the store at once,** because thousands in the same moment fail
  (`netlify/lib/storage/store.ts`).
- **Everything has a limit,** such as 4,800 page views counted a day, so a flood can't fill the store.

`npm run test:speed` checks the public pages on a slow phone, and `tests/scale.test.ts` checks the rest.

## How it looks

- **Type:** [Newsreader](https://github.com/productiontype/Newsreader) for posts and page titles, and
  [Inter](https://rsms.me/inter/) for everything around it. Both are open source (SIL Open Font License)
  and served from this site.
- **Light and dark** follow the reader's device until they use the switch. Each color in
  `src/styles/global.css` is one `light-dark()` pair, so both versions are always side by side.
- **Every size of screen:** the menu always fits on one line. On phones it keeps the home page, writing and
  projects. The guestbook and the links to my profiles move to the footer, so nothing hides behind a button.
- **Small touches** share one idea, the green dot that marks today on the home page's timeline. It moves
  along the menu, ends each post, and marks what was just sent or published. It's nearly all CSS, in
  `src/styles/motion.css`, and nothing moves for people who ask for less motion.
- **The paper plane** comes from my first site, along with the balloon, airliner, rocket and saucer beside
  my career. I commissioned them, and I own them, so [they aren't part of the license](../LICENSE-CONTENT.md).
  Setup gives a copy simple drawings instead.
- **Sharing** is plain links, with no scripts from other companies. Each post gets its own preview
  picture, drawn from its title by `src/lib/card.ts`.
