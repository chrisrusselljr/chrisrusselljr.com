# How the website does, and who's reading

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

- **It starts with what's growing:** visits, reading, replies, shares and AI agents, against the day, the week
  and the month before. [How a change is worked out](growth.md#how-a-change-is-worked-out) is the same for my following.
- **Shares are the share buttons people press under a post.** Nobody can tell if they went on to post it.
- **Each page view stands alone.** It has a random id that lasts until the page closes, so nothing links
  one visit to another. That means visits can be counted, but not unique people.
- **A yes changes that.** It sets a cookie with a random id, and `netlify/lib/stats/remembered.ts` keeps what
  that reader opens, for a year. If they give me an email address, it's linked. They can undo it at
  `/privacy/`, and I can delete anyone. Claude never sees these histories or any address.
- **A yes covers their Google account too,** if they sign in. The notice says so. Then `/studio/stats/`
  shows their name and picture, one history for all their browsers, and what they wrote while signed in.
- **Every agent has a history**, also for a year: what it opened or used, when, the name it gave, and
  whether its company proved it was theirs.
- **Our own tests don't count** if the address ends in `?utm_source=test`.
- **The privacy page promises all of this**, so change them together.
- **Reading is time, not scrolling.** Someone who jumps to the end hasn't finished. Words only count as
  read if there was time to read them, at up to 450 words a minute.
- **Old views are deleted.** Finished days are added up and only the totals are kept.
- **Anyone can say no** at `/privacy/`, or with their browser's Global Privacy Control or Do Not Track.
- **Opening the page is quick.** What was added up is saved in the `summaries` store, so the next time only what
  changed is read (`netlify/lib/storage/saved-work.ts`). The browser also shows the numbers from last time
  until the newest arrive. It never keeps the list of readers, and signing out deletes the rest.
  `summaries` also has the pages that each remembered reader opened, by their random id. Forgetting anyone
  deletes that, and so does each night's tidying.
- **Why not a ready-made tool?** The free ones either can't show where people slow down or don't let
  Claude read the numbers.

## Whole visits

What's above counts page by page. Footfall, my own counter in a repository of its own, connects the pages of one
visit, so I can see how people move through the site and where they stop. It's off until its three
[settings](settings.md) are there. Then both count, and each shows what the other can't:

- **`/studio/stats/`** has how far people read, each agent's history, and the readers I can remember.
- **Footfall** has the chart, where people are, what they use, campaigns, and what they did in one visit.
- The Growth and Launches pages use the site's own count, because Footfall's reports stop at 90 days.

```mermaid
flowchart LR
  person([Reader]) -- counter.js --> site["/api/footfall"]
  agent([AI agent]) --> site
  site -- send key --> footfall[(Footfall)]
  footfall --> page[Its own page]
  footfall -- owner key --> claude([Claude])
```

- **Browsers only talk to this site.** `netlify/functions/footfall.mts` passes on what they did, and leaves out the
  same people as the count above. Previews send nothing.
- **It stores nothing in anyone's browser.** `/privacy/` says how the pages of a visit are connected, and for how
  long. That part shows only while Footfall is on, so turn it on with a new deploy and not in between.
- **"See whole visits" on `/studio/stats/`** opens it and signs me in.
- **Claude can do the same** with `get_visits`, `save_visit_steps` and `mark_visit_chart`.
- **A new post puts itself on the chart.**

To count something else people do, give it `data-did="Copied my email"`, or call `did()` from
`src/scripts/footfall.ts`. Start with a verb, because the name shows as it is. Never put in anything someone typed.

People can ask for new posts by email. Their addresses are saved under Contacts, and nothing sends to them
yet.

To count something that isn't a link, give it a `data-count="short-name"` attribute. To name the place a
link was shared, end it with `?utm_source=linkedin`.
