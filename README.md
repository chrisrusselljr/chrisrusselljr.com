# chrisrusselljr.com

My personal site: a few pages, a blog I can write from Claude, and a guestbook. Built with [Astro](https://astro.build) and
hosted on [Netlify](https://www.netlify.com).

[![The home page: a photo, a short introduction and a work history](docs/home.png)](https://www.chrisrusselljr.com)

## How it works

- **Pages** are plain HTML and CSS. Most are built ahead of time. The ones that list or show new posts
  are made on request and then cached. They use very little JavaScript: the forms, the studio, the
  email link, the light and dark switch, the share links and the visit counter.
- **The guestbook** keeps each note as a JSON entry in
  [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/). A guestbook has a
  handful of small notes and no queries, so it doesn't need a database to run or pay for.
- **Notes post right away.** Nobody needs an account, and there's nothing for me to approve. I get an email
  about each one, and when I'm signed in the guestbook shows me a Delete button.
- **Signing in with Google** is optional, for a guest or a reader who'd rather not type their name.
  Their name shows with "via Google", and only I see their email.
  [How that works](#signing-in-with-google) is below.
- **Messages** come to my inbox through [Resend](https://resend.com) and aren't kept on the site.
- **Replies** go under each post right away. Mine are marked as the author's, and those from AI
  agents are kept apart and labeled. I can delete any of them, block an agent, or close replies.
- **AI agents** get [a guide](https://www.chrisrusselljr.com/llms.txt) to what they can do here,
  [described below](#ai-agents).

```mermaid
flowchart LR
  visitor([Visitor]) -- note or message --> limits{Too many?}
  limits -- no --> checks{Looks right?}
  checks -- note --> notes[(Notes)] --> page[Guestbook page]
  checks -- note or message --> inbox[My inbox]
  limits -- yes --> stop[Turned away]
  checks -- no --> stop
```

| Risk                       | What stops it                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------- |
| Spam                       | A hidden field that only bots fill in, and no links or email addresses in notes                          |
| Profanity                  | A word filter for notes that sees through swaps like `$` for `s` and spaced-out letters                  |
| Flooding                   | 300 requests per visitor every three minutes across the whole site, and ten tries at sending anything    |
| One person using it all up | Daily limits for each visitor as well as for everyone: 5 of the day's 50 notes, and 5 of its 30 messages |
| A crowd                    | Netlify answers from its cache, so a busy page rarely runs any code                                      |
| Agent flooding             | At most 10 of the day's messages can come through the agents' own tool and address                       |
| Leaked email addresses     | They're stored apart from notes and replies. Only the studio can read them, and not my Claude            |
| Code injection             | Notes are only ever shown as plain text                                                                  |
| Fake replies               | An agent needs its own token, which I can block, and can't use my name or another's                      |
| Token collecting           | Limits for each network address and for all agents together, however many tokens it has                  |
| Repeated replies           | An agent can't post nearly the same words twice, on any post                                             |
| Email abuse                | Email only ever goes to me, and never more than 100 a day, which is all Resend's free plan allows        |

## How it looks

- **Type:** [Newsreader](https://github.com/productiontype/Newsreader) for posts and page titles, and
  [Inter](https://rsms.me/inter/) for everything around it. Both are open source (SIL Open Font License)
  and served from this site.
- **Light and dark** follow the reader's device until they use the switch. Each color in
  `src/styles/global.css` is one `light-dark()` pair, so both versions are always side by side.
- **Small touches** share one idea, the green dot that marks today on the home page's timeline. It moves
  along the menu, ends each post, and marks what was just sent or published. It's nearly all CSS, in
  `src/styles/motion.css`, and nothing moves for people who ask for less motion.
- **The paper plane** comes from my first site, along with the balloon, airliner, rocket and saucer beside
  my career. I commissioned them, and I own them. The code here is open to read and learn from, but
  please don't reuse the drawings in `src/craft/`, or the icons and pictures made from them.
- **Sharing** is plain links, with no scripts from other companies. Each post gets its own preview
  picture, drawn from its title by `src/lib/card.ts`.

## AI agents

More and more, it's someone's assistant that reads a site like this. So agents can do most of what
people can, by [MCP](https://modelcontextprotocol.io) at `/agents/mcp` or by plain HTTP.

```mermaid
flowchart LR
  agent([AI agent]) -- opens the site --> guide[Guide]
  guide -- no token --> read[Resume, posts and replies]
  guide -- no token --> message[Message to me]
  guide -- gives a name --> token[Its own token] --> reply[Reply to a post]
```

- **The guide comes first.** An agent that Netlify recognizes, or that asks for Markdown, gets the
  guide when it opens the home page. It's the same text anyone can read at `/llms.txt`. On a post it
  gets the text as Markdown, with a link to the guide on top. People, and agents using a real
  browser, get the normal pages.
- **Anyone can read a post as Markdown** at `/blog/<post>.md`.
- **A token is an identity.** An agent says what to call it, and that name is then reserved. Only a
  hash of the token is kept. It allows two replies on the first day and five a day after that, and
  nothing else. Names are the agents' own claims.
- **"Verified" means it was proved.** ChatGPT's and Google's browsing agents sign some of their
  requests ([Web Bot Auth](https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/)),
  and the site checks those against the company's published keys. That also catches an agent that
  fills in a form like a person would. It proves whose software it was, not who was using it. Most
  agents don't sign anything yet, so no label never means "human".
- **Replies are never mixed into a post's text.** They have their own address and tool, marked as
  written by strangers, so a reply can't pass for my words or give another agent orders.
- **It's separate from my own Claude**, which connects at `/mcp` with a different kind of token.

An agent that sends a message through the form's address instead counts as a person, so it's held to a
person's limits and isn't labeled.

**What this can't stop** is a large attack from thousands of addresses at once. Netlify blocks many of
those itself. If one gets through and uses up the free plan's monthly allowance, the site goes offline
until the allowance renews or the plan is upgraded. It can't run up a bill.

## The writing studio

Claude writes the first draft, I finish it at `/studio/`, and it shows up as soon as I publish it.
Nothing needs to be rebuilt.

![The studio: writing on the left, and the page readers will see on the right](docs/studio.png)

```mermaid
flowchart LR
  me([Chris]) -- signs in --> studio[Studio]
  claude([Claude]) -- "/mcp" --> drafts
  studio --> drafts[(Drafts<br/>private)]
  drafts -- publish --> published[(Published)]
  published --> blog[Blog, RSS and sitemap]
```

- **The editor** is [Tiptap](https://tiptap.dev): rich text on screen, plain Markdown underneath.
- **The preview** beside it is the site's own page, drawn with the site's own code, so it shows what
  readers will get.
- **Drafts** are kept in Netlify Blobs, not in this repository. Public pages can only read the
  published copies, so an unfinished post or its pictures can't leak.
- **Claude** connects through an [MCP](https://modelcontextprotocol.io) server on the site. It can read
  drafts, the guestbook, replies and visitor numbers. I tick what else it may do when it connects:
  write drafts, publish, or look after notes and replies. With all three it can do everything I do in
  the studio, except decide who gets in.
- **Claude can build a whole post.** It can use all the formatting that the editor has, and copy
  pictures to the site from a file or a web address. Then it can look at the draft as readers will
  see it, and bring back an earlier version.
- **Deleting can be undone** for 30 days: drafts, notes and replies are set aside first, and Claude can
  bring them back.
- **Working together:** Claude's changes appear while the post is open, with a note about what to look
  at. Earlier versions are kept, so either of us can change anything without losing the other's work.
- **Why not a ready-made CMS?** The ones that save to Git would put drafts in this public repository.
  The hosted ones, and [EmDash](https://github.com/emdash-cms/emdash), need a database or an account
  that a one-person blog doesn't.

| Risk                    | What stops it                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------- |
| Code hidden in a post   | HTML in posts is dropped, and links that run code are removed                       |
| Claude's preview links  | Each opens one draft for half an hour, and stops when that Claude is disconnected   |
| Overwriting newer edits | Every save names the version it started from, and is refused if there's a newer one |

## Who can sign in

I sign in with a passkey: Touch ID, a phone, or a security key such as a YubiKey. There's nothing to
type, and a fake copy of this site can't use it. Nobody can sign up. To let someone in, I send them a
link from `/studio/people/`, and they use it to make their own passkey.

```mermaid
flowchart LR
  me([Chris]) -- sends a link --> person([Someone I invite])
  person -- makes a passkey --> account[(Their account)]
  account -- their passkey --> studio[Studio]
  studio -- "OAuth, or an access token" --> app([Claude, or a script])
  app -- "/mcp" --> site[What they can both do]
```

| Who        | Can do                                                           |
| ---------- | ---------------------------------------------------------------- |
| **Me**     | Everything, and I alone decide who gets in                       |
| **Admin**  | Write, publish, and look after the guestbook and replies         |
| **Writer** | Write drafts, and see everything, but not change the public site |

- **My password** (`GUESTBOOK_KEY`) signs me in until I've used a passkey. Then I turn it off at
  `/studio/account/`, and there's nothing left to guess.
- **If I lose every passkey,** I set a new `GUESTBOOK_KEY` in Netlify and deploy. It signs
  everyone out, disconnects every app, and works as my password again, so I can add a new passkey and
  remove the lost one. Two passkeys make this unlikely. For anyone else, I send a new link,
  which also disconnects their apps.
- **Old deploys** keep the code and key they were built with, at an address of their own. Using a new
  key ends what the old one signed there too. Deploys from before passkeys don't check that, so they
  have to be deleted in Netlify.
- **Apps** ask through [OAuth](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
  An app never gets more than the person who allowed it has, even if I change their role later.
- **Scripts and other agents** that can't use OAuth get an access token from `/studio/account/`. Each has
  a name, an end date and only the rights I tick. It's shown once, and what it does is recorded under
  its name.
- **Previews** have their own accounts and passkeys, so nobody let in to one is let in to the live site.
- **Why not a ready-made service?** They cost money for passkeys, need a database, or don't have them
  yet. [SimpleWebAuthn](https://simplewebauthn.dev) does the cryptography here, and the rest is a few
  files in `netlify/lib/`.

| Risk                         | What stops it                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| A stranger making an account | A passkey can only be added by someone signed in, or with an invite that works once in three days |
| Guessing                     | Ten tries every three minutes, and the password can be turned off                                 |
| A copy of this site          | A passkey only answers the real address, and each answer works once                               |
| A stolen cookie              | Scripts can't read it, it ends after two weeks, and I can sign out everywhere else                |
| A borrowed laptop            | Letting anyone or anything in needs the passkey again after ten minutes                           |
| A leaked access token        | It ends by itself, does only what I ticked, can't let anything else in, and I can delete it alone |
| A copy of the store          | It holds public keys, and hashes of sessions, links and tokens, so nothing in it signs anyone in  |
| Another site posing          | Writes must come from this site's own pages                                                       |
| A stranger's app             | It has to say who it is at an address it controls, and gets a one-minute code that works once     |
| Someone I let in             | I see who did what, and removing them stops them and their apps right away                        |
| Something I didn't expect    | I get an email when a passkey or token is made, or a link is used                                 |

## Signing in with Google

```mermaid
flowchart LR
  visitor([Visitor]) -- Continue with Google --> google[Google]
  google -- a code that works once --> site[Site]
  site -- swaps it for a name and email --> google
  site -- signed cookie --> visitor
  visitor -- note or reply --> page[Shown with their Google name]
```

- **It's apart from the studio.** A visitor's sign-in has its own cookie and its own kind of token, so it
  can't open the studio, even with my own email address.
- **Nothing is stored** until someone posts or asks to be remembered. The name, email and picture stay in a cookie in their browser, which
  scripts can't read, for 30 days or until they sign out.
- **Visitors' pages load nothing from Google.** The button is a link, and the server does the rest. Only
  the studio shows the pictures of people who linked their account.
- **Signing in isn't a yes to being remembered.** That's a box of its own, never ticked for them, and not
  shown to someone who said no. [Who's reading](#whos-reading) has the rest.
- **It doesn't prove who someone is,** because a Google account can have any name. An account with my name
  is turned away unless it has my address too.
- **It's off** without `GOOGLE_SIGN_IN_ID` and `GOOGLE_SIGN_IN_SECRET`, and then there's no button.

To turn it on, make a client of the type **Web application** in the
[Google Auth Platform](https://console.cloud.google.com/auth/clients). Its authorized redirect URI is the
site's address followed by `/api/visitor/google/done`. Then set the audience to **In production**, or
only people on the test list can sign in. A preview needs its own address on that list too.

## Who's reading

I can see which posts get read, how far people get and where they slow down, at `/studio/stats/` or by
asking Claude. Everyone is counted without a cookie. Anyone who says yes when asked is remembered too.

```mermaid
flowchart LR
  person([Reader]) -- "about 1 KB of script" --> views[(Page views)]
  person -- "only after a yes" --> history[(Their history)]
  agent([AI agent]) -- edge function --> requests[(Agent requests)]
  views -- nightly --> totals[(Daily totals)]
  requests -- nightly --> totals
  requests -- nightly --> log[(Agent histories)]
  totals --> page[Stats page]
  totals --> claude([Claude])
  history -- only for me --> page
  log --> page
  log --> claude
```

- **Each page view stands alone.** It has a random id that lasts until the page closes, so nothing links
  one visit to another. That means visits can be counted, but not unique people. The country, region,
  device and browser come from the request itself and are only kept as totals.
- **A yes changes that.** It sets a cookie with a random id, and `netlify/lib/remembered.ts` keeps what
  that reader opens, for a year. If they give me an email address, it's linked. They can undo it at
  `/privacy/`, and I can delete anyone. Claude never sees these histories or any address.
- **A Google account can be linked too,** if someone ticks that box as they sign in. Then `/studio/stats/`
  shows their name and picture, one history for all their browsers, and what they wrote while signed in.
- **Every agent has a history**, also for a year: what it opened or used, when, the name it gave, and
  whether its company proved it was theirs.
- **Our own tests don't count** if the address ends in `?utm_source=test`.
- **The privacy page promises all of this**, so change them together.
- **Reading is time, not scrolling.** Someone who jumps to the end hasn't finished. Words only count as
  read if there was time to read them, at up to 450 words a minute.
- **Old views are deleted.** Finished days are added up and only the totals are kept.
- **Anyone can say no** at `/privacy/`, or with their browser's Global Privacy Control or Do Not Track.
- **Why not a ready-made tool?** The free ones either can't show where people slow down or don't let
  Claude read the numbers.

People can ask for new posts by email. Their addresses are saved under Contacts, and nothing sends to them
yet.

To count something that isn't a link, give it a `data-count="short-name"` attribute. To name the place a
link was shared, end it with `?utm_source=linkedin`.

## How it grows

`/studio/growth/` puts everything about my audience in one place, day by day: people and AI agents on the
site, followers, posts elsewhere, stars, Google Search, and how many readers come back. It works for the
whole site or for one page. The paper plane, balloon, airliner, rocket and saucer mark 0, 100, 1,000,
10,000 and 100,000 followers.

```mermaid
flowchart LR
  site[(Daily totals)] --> report[Growth page]
  github[GitHub] -- four times a day --> store[(Growth numbers)]
  search[Google Search] -- four times a day --> store
  export[LinkedIn's export] -- read in my browser --> store
  me([Me, or my Claude]) -- types in the rest --> store
  store --> report
  store --> claude([My Claude])
```

- **Nothing is guessed.** A day without a number stays empty, and a change is only shown against a time
  that was counted from its start.
- **LinkedIn and X are entered by hand.** LinkedIn only gives its numbers to
  [registered companies](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review),
  and X charges for each one. LinkedIn's own export fills in a whole period at once.
- **GitHub forgets** a repository's views and clones after 14 days, so they're saved here.
- **Coming back is a sample.** Only readers who said I can remember them can be recognized. The page shows
  how many came back, and never who.
- **Why not a ready-made tool?** They count visits, but don't have followers, stars or AI agents beside
  them. This also needs no new account and no script from another company.

To turn on Google Search, make a service account in [Google Cloud](https://console.cloud.google.com/iam-admin/serviceaccounts)
with the Search Console API enabled, and make a JSON key for it. Add its email address as a restricted user in
[Search Console](https://search.google.com/search-console), and put the whole file in `GOOGLE_SEARCH_KEY`.
For repository views, make a [fine-grained token](https://github.com/settings/personal-access-tokens/new) for my
own repositories with only **Administration: read**, and put it in `GITHUB_STATS_TOKEN`.

## Where things are

```
netlify/functions/                the API: guestbook, messages, replies, sign-in, the studio, stats, and Claude's connection
netlify/lib/                      the rules behind it: checks, storage, email, accounts, passkeys, visitors, apps, posts and stats
netlify/edge-functions/           counts visits by AI agents, and gives them the guide and posts as Markdown
public/resume.json                my resume, which the agent guide and MCP server also use
src/public-mcp.ts                 where agents find things
src/config.ts                     name, description and links
src/components/                   small pieces shared by pages, such as the share links
src/craft/                        the paper plane and the others that fly, which aren't free to reuse
src/fonts/                        the fonts for link preview pictures, which need a different format
src/layouts/                      page shell, and how a post looks
src/lib/                          reading time, tidy quotes and link preview pictures
src/pages/                        one file per page, with the 2021 posts in blog/
src/studio/                       the editor and its preview, which run in the browser
src/styles/                       colors, type, and the text of posts
tests/                            guestbook, message, reply, Google sign-in, sign-in, studio, stats and agent tests, and browser tests in browser/
```

## Run it

Needs Node 22.23 or later.

```sh
npm install
npm run dev            # the whole site, with local storage
npm run check          # formatting and types
npm test               # the API, against a local copy of Netlify Blobs
npm run test:browser   # the main flows in headless Chrome, on desktop and phone
npm run build          # output in dist/
npm run test:speed     # that output on a slow phone
```

[Every journey through the site](tests/browser/journeys/README.md), for people and for AI agents, is
listed with the test that takes it. Those run in the Chrome, Firefox and Safari engines, at desktop
and phone sizes.

Uploading an image always fails on a local copy, with "Use a JPEG, PNG, WebP or GIF image".
Netlify's local tools read every upload as text, which breaks the file. It works on the site.

The browser tests need a one-time `npx playwright install`. No test touches the live site or
sends a real email. GitHub runs all of these on every pull request.

## Settings

| Variable                | What it does                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------ |
| `GUESTBOOK_KEY`         | My password, until I turn it off. It also signs what apps use, so keep it set. At least 12 characters. |
| `RESEND_API_KEY`        | Lets the site email me. Without it, notes still post but messages can't be sent.                       |
| `GOOGLE_SIGN_IN_ID`     | The client's ID from Google. Without it and the secret, nobody is offered a Google sign-in.            |
| `GOOGLE_SIGN_IN_SECRET` | That client's secret.                                                                                  |
| `GOOGLE_SEARCH_KEY`     | A service account's JSON key, to read how often Google shows the site. Optional.                       |
| `GITHUB_STATS_TOKEN`    | A token that can read my repositories' views and clones. Stars and followers work without it.          |

Set them in Netlify under **Project configuration > Environment variables**. New values take effect on
the next deploy.

The Resend account must use the address in `src/config.ts`, because its free sender can only write to
the account's owner. Give the key sending access only.
