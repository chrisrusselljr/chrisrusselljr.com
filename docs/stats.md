# Who's reading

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
- **A yes changes that.** It sets a cookie with a random id, and `netlify/lib/stats/remembered.ts` keeps what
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
