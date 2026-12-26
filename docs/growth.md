# How my following grows

The studio's Stats page has two parts. **Following**, at `/studio/growth/`, is about me: followers, how my
posts do on LinkedIn and X, stars and email signups. **Website**, at `/studio/stats/`, is about
[who's reading](stats.md). Both say what's growing in the same way. The paper plane, balloon, airliner, rocket and saucer mark 0, 100, 1,000,
10,000 and 100,000 followers.

```mermaid
flowchart LR
  site[(Daily totals)] --> website[Website]
  github[GitHub] -- four times a day --> store[(Growth numbers)]
  search[Google Search] -- four times a day --> store
  linkedin[LinkedIn, through Zernio] -- four times a day --> store
  x[X] -- once a day --> store
  me([Me, or my Claude]) -- anything else --> store
  store --> following[Following]
  store -- Google Search --> website
  store --> claude([My Claude])
```

## How a change is worked out

Every number is compared with the day, the week and the 30 days before
(`netlify/lib/progress/progress.ts`). Green and ▲ mean it went up, and red and ▼ mean it went down.

- **Only whole days are compared,** in UTC. Today isn't over, so it would always look like a drop.
- **Only what was counted is compared.** If a day is missing from either side, the page says when there'll be
  enough instead.
- **Under 10, it shows the difference** and not a percentage, because going from 1 to 3 isn't "200% growth" that means
  anything. Followers always show the difference.
- **"Built up" draws the running total** over the same number of days before, so I can see if I'm ahead.
- **X only gives each post's total so far,** so the site saves the sum every morning. What was gained is the
  difference between two mornings.
- **My Claude gets the same comparisons** as `progress`, from `get_growth` and `get_reader_stats`.

## Where the numbers come from

- **Nothing is guessed.** A day without a number stays empty, and a change is only shown against a time
  that was counted from its start.
- **LinkedIn comes through [Zernio](https://zernio.com).** LinkedIn only gives its numbers to
  [registered companies](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review),
  and Zernio is one. The site connects it as read-only, so Zernio refuses to post. LinkedIn has no way to list
  my posts, so how each one did still comes from its own export.
- **Google Search is read, and sent my sitemap when I publish.** Google only allows the second with access to
  manage Search Console, so that's what I give it, and the site does nothing else with it. I allow it with my own
  Google account, and what Google gives the site for it is kept locked with a key that isn't in the store. Visitors who sign in are never asked for it. To take it
  back, remove the site from [my Google Account](https://myaccount.google.com/connections).
- **My Claude can check them all right away,** without waiting for the next of the four checks.
- **X is read once a day,** because it [charges for each number](https://docs.x.com/x-api/getting-started/pricing):
  a cent for my followers and half a cent for each of my last ten posts.
- **A number that's read replaces one that was typed in** for the same day.
- **Without those keys,** the page asks me for the numbers, or for LinkedIn's export.
- **GitHub forgets** a repository's views and clones after 14 days, so they're saved here.
- **Coming back is a sample.** Only readers who said I can remember them can be recognized. The page shows
  how many came back, and never who. My Claude doesn't get groups of fewer than five.
- **Why not a ready-made tool?** They count visits, but don't have followers, stars or AI agents beside
  them. This also needs no script from another company.

## Turn on the optional numbers

For LinkedIn, make a [Zernio](https://zernio.com) account, and put an API key in `ZERNIO_API_KEY`. Then choose
**Connect LinkedIn** on the growth page. Zernio's own button would also let it post.

For X, make an app in the [X developer console](https://console.x.com), add some credit, and put the app's bearer
token in `X_API_TOKEN`. With auto-recharge off, it can't cost more than that.

For Google Search, set up [signing in with Google](google.md) if it isn't yet. In the same Google Cloud project,
turn on the [Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com), and
add the site's address followed by `/studio/growth/` to the client's authorized redirect URIs. Then choose
**Connect Google Search** on the growth page, with the account that has the site in
[Search Console](https://search.google.com/search-console). Google warns that it hasn't checked the app, because
the app is only mine. A service account's key in `GOOGLE_SEARCH_KEY` works too, once Search Console has its
address as a restricted user.

For repository views, make a [fine-grained token](https://github.com/settings/personal-access-tokens/new) for my
own repositories with only **Administration: read**, and put it in `GITHUB_STATS_TOKEN`.
