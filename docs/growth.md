# How it grows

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
  how many came back, and never who. My Claude doesn't get groups of fewer than five.
- **Why not a ready-made tool?** They count visits, but don't have followers, stars or AI agents beside
  them. This also needs no new account and no script from another company.

## Turn on the optional numbers

For Google Search, make a service account in [Google Cloud](https://console.cloud.google.com/iam-admin/serviceaccounts)
with the Search Console API enabled, and make a JSON key for it. Add its email address as a restricted user in
[Search Console](https://search.google.com/search-console), and put the whole file in `GOOGLE_SEARCH_KEY`.
For repository views, make a [fine-grained token](https://github.com/settings/personal-access-tokens/new) for my
own repositories with only **Administration: read**, and put it in `GITHUB_STATS_TOKEN`.
