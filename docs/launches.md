# Launches

`/studio/mission-control/` is where I plan a launch and see how it did. I pick a project, a day and the
places I'll post it, and get a link for each one. Only I can open it.

```mermaid
flowchart LR
  me([Me]) -- plans a launch --> launches[(Launches)]
  launches -- a link for each place --> places[Hacker News, Reddit and others]
  places -- visitors --> page[The project's page]
  page -- views and tries, by place --> totals[(Daily totals)]
  totals --> control[Mission control]
  launches --> control
  github[GitHub stars] --> control
  control --> claude([My Claude])
```

- **The number to compare is how many of every 100 views try it.** It's fair to a small launch, and it
  shows whether people want the thing or only liked the post.
- **A try is a press on a button that gets someone started,** such as Download. The button has a
  `data-count` that starts with `try-`. Pressing it doesn't prove that they installed it.
- **Launches are compared over the same number of days,** 1, 7 or 30, so an older one doesn't win by
  being older. Days are in UTC, like all the site's counts.
- **A place counts with or without its link.** Someone who comes from `news.ycombinator.com` counts for
  Hacker News too. Apps often don't say where a visitor came from, which is why the links matter.
- **Nothing new is kept about visitors.** The daily totals now also say how many views from each place
  led to a try.
- **Nothing is guessed.** A number that nobody has is a dash, not a zero.
- **It never posts anything.** It copies the link and opens the place, and I write the post.
- **Reddit is only counted by its links,** because it
  [closes its public API](https://www.techrepublic.com/article/news-reddit-rss-public-api-shutdown/) in March 2027.

To add a place, add it to `src/lib/places.ts`. To make a project count tries, give its button
`data-count="try-<name>"`.
