# Who's reading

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
