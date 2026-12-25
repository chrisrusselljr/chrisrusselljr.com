# When something goes wrong

Start with the row that fits. Nothing here deletes any data.

| What you see                                                 | Do this                                      |
| ------------------------------------------------------------ | -------------------------------------------- |
| The site broke after something was merged                    | [Undo a release](#undo-a-release)            |
| The site doesn't open at all                                 | [The site is down](#the-site-is-down)        |
| An email that a scheduled job failed or stopped, or an issue | [A job failed](#a-job-failed-or-is-late)     |
| Posts, notes or replies are gone                             | [Restore a backup](backups.md#restore)       |
| An email about a passkey or token that wasn't me             | [Someone else got in](#someone-else-got-in)  |
| A key or password was in a chat, a commit or a screenshot    | [A key leaked](#a-key-leaked)                |
| Every passkey is lost                                        | [Who can sign in](accounts.md), second point |

## Undo a release

It takes a few seconds, because Netlify keeps every earlier release.

1. In Netlify, open **Deploys** and choose the last one that worked.
2. Press **Publish deploy**.
3. In the list of deploys, choose **Lock to stop auto publishing**. Otherwise the next merge replaces it.
4. On GitHub, open the pull request that broke it and press **Revert**. Merge that once its checks pass.
5. Back in Netlify, unlock it with **Unlock to start auto publishing**.

Posts, notes and settings are kept apart from releases, so they stay as they are.

## The site is down

1. Look at [Netlify's status page](https://www.netlifystatus.com). If it's them, wait.
2. In Netlify, check whether the project is paused for reaching the plan's monthly allowance. Then it's
   back when the allowance renews, or once the plan is upgraded.
3. Open the newest deploy. If it failed, its log says why, and the one before it is still up.
4. If only some pages fail, look at **Logs > Functions** for the error. Then
   [undo the release](#undo-a-release).

## A job failed or is late

| Job                | What it does                                       | When (UTC)                      |
| ------------------ | -------------------------------------------------- | ------------------------------- |
| `close-stats`      | Adds up yesterday's visits, and deletes what ended | 3:20 AM                         |
| `back-up`          | Sends the locked copy                              | Every ten minutes, 4 to 4:50 AM |
| `collect-growth`   | Checks followers, stars and searches               | 5:50 and 11:50 AM and PM        |
| `collect-comments` | Looks for new comments                             | Every hour                      |
| `keep-ready`       | Opens the public pages, as each deploy does        | 1:35 and 7:35 AM and PM         |
| `watch-jobs`       | Emails me when one of the others stops             | Every hour                      |

1. Open **Logs > Functions** in Netlify and choose the job, to see what stopped it.
2. Choose **Run now** there. A job can always run again.
3. If it's another company's key that ended, make a new one and put it in [the settings](settings.md).

Every job tries again by itself. The issue on GitHub closes on the day after they've all worked.

## Someone else got in

1. In Netlify, set a new `GUESTBOOK_KEY` and deploy. It signs everyone out and disconnects every app,
   on old deploys too.
2. Sign in with it. Then remove any passkey you don't know at `/studio/account/`, and any person at
   `/studio/people/`, which also shows what they did.
3. Add a new passkey if you lost yours, and turn the password off.
4. Compare the posts with their earlier versions, and look at what was deleted. It can be brought back for
   30 days.

## A key leaked

Taking it out of the chat or the commit isn't enough. Make a new one, and then end the old one.

1. Make a new key where the old one came from. [The settings](settings.md) say what each is for.
2. Put it in Netlify under **Project configuration > Environment variables**, and deploy.
3. End the old one where it came from.

For `GUESTBOOK_KEY`, setting a new one is enough. If the private key for backups leaked, make a new pair
with `npm run backup -- key`. Older backups still open with the old one, so keep it until they're gone.
