# Backups

Every night the site sends a locked copy of its data to another company's storage, Cloudflare R2. At
worst I lose a day of changes, and I can have the site's data back in under an hour. It's off until you
[turn it on](#turn-it-on).

```mermaid
flowchart LR
  store[(Netlify Blobs)] -- 4 AM UTC --> pack[Packed, then locked with the public key]
  pack --> vault[(Cloudflare R2)]
  vault -- npm run backup --> mac[My computer, with the private key]
  mac -- puts back what's missing --> store
  github[GitHub, every day] -- did every job run? --> site[The site] -.-> store
```

## What it promises

| #   | Requirement                                                                                              | What proves it                                  |
| --- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1   | Every live store is copied each night. One that's added later is included without anyone remembering to. | `tests/backup.test.ts`                          |
| 2   | At most a day of changes can be lost.                                                                    | The schedule, and the check in 9                |
| 3   | A full restore takes under an hour, by following the steps below.                                        | [The rehearsal](#rehearse-it), timed            |
| 4   | Data is locked before it leaves the site, and nothing on the site can unlock it.                         | `tests/backup.test.ts`                          |
| 5   | Nobody can delete or change a backup for 30 days, even with the site's own settings.                     | [The last step of turning it on](#turn-it-on)   |
| 6   | Backups are gone after about 35 days, and pictures and videos after about 70. The privacy page says so.  | The bucket's rules                              |
| 7   | A restore never replaces anything unless it's told to, and never deletes anything.                       | `tests/backup.test.ts`                          |
| 8   | A scheduled job that fails emails me, at most once a day for each job.                                   | `tests/backup.test.ts`                          |
| 9   | A job that stops running emails me within a few hours, and GitHub notices too.                           | `tests/backup.test.ts`, `scripts/check-jobs.ts` |
| 10  | Sign-ins, app connections, invites and visitors' scrambled addresses are never copied.                   | `tests/backup.test.ts`                          |
| 11  | A night's work that doesn't fit in Netlify's 30 seconds carries on in the next run.                      | `tests/backup.test.ts`                          |
| 12  | Every pull request backs up a site, restores it into an empty one, and compares every entry.             | `tests/backup.test.ts`                          |

## How it works

- **Small entries go in one file:** posts, notes, replies, readers, stats and accounts. Each night's file
  stands alone, so restoring never needs an earlier one. `netlify/lib/backup/snapshot.ts` describes it.
- **Pictures and videos go one by one,** once a month each, because they're large and never change. The
  bucket can then delete by age alone, and the site never needs to delete anything.
- **It runs six times, ten minutes apart.** Netlify stops a scheduled function after 30 seconds, and each
  run picks up what's left.
- **It locks but can't unlock.** The site only has a public key. Someone who got into the site or the
  bucket couldn't open a single backup.
- **Everything is included unless `netlify/lib/backup/contents.ts` leaves it out,** and that file says why.
- **Failures don't stay quiet.** The site emails me about a job that failed. Every
  hour it also looks for one that has stopped running. In case Netlify's whole schedule stops or the site
  is down, `.github/workflows/watch.yml` asks every day, and opens an issue assigned to me.
- **There's nothing to check by hand.** No email means that it's working.

## Turn it on

You need a [Cloudflare](https://dash.cloudflare.com) account with R2 turned on. Its free 10 GB is plenty.

1. Make the bucket and its rules, on your own computer. The first command signs you in.

   ```sh
   npx wrangler login
   npx wrangler r2 bucket create site-backups
   npx wrangler r2 bucket lock add site-backups keep "" --retention-days 30
   npx wrangler r2 bucket lifecycle add site-backups old-snapshots snapshots/ --expire-days 35
   npx wrangler r2 bucket lifecycle add site-backups old-pictures large/ --expire-days 70
   ```

2. In Cloudflare, under **R2 > Manage API tokens**, make a token with **Object Read & Write** for that
   bucket only. Keep the page open, because it shows the secret once.
3. Run `npm run backup -- key`. Save the private key in your password manager, and a second copy somewhere
   else, such as on paper. **Without it, nobody can open the backups.** It never goes in Netlify.
4. In Netlify, add the five `BACKUP_` settings from [the list](settings.md), then deploy again.
5. Under **Functions > back-up** in Netlify, choose **Run now**. Then [rehearse a restore](#rehearse-it).
6. Check that the lock works. This must be refused:
   `npx wrangler r2 object delete site-backups/snapshots/<a file's name> --remote`

The privacy page starts to mention backups by itself. It names Cloudflare, so change it if you use
another company.

## Rehearse it

Do this after turning it on, every three months, and after changing anything in `netlify/lib/backup/`.

1. Put the five `BACKUP_` settings in `.env`, which Git ignores.
2. Run `npm run backup -- check`, and paste the private key when it asks.

It restores the newest backup into an empty store on your computer, compares every entry, and says how
long it took. The live site isn't touched.

## Restore

1. Put the five `BACKUP_` settings in `.env`, with two more: `NETLIFY_SITE_ID`, from **Project
   configuration** in Netlify, and `NETLIFY_AUTH_TOKEN`, a personal access token from **User settings >
   Applications**. That token opens your whole Netlify account, so give it one day to live.
2. Run `npm run backup -- list` and choose a night from before things went wrong.
3. Run `npm run backup -- check 2026-12-24` with that date, to see that it's good and what's in it.
4. Run `npm run backup -- restore 2026-12-24`. It puts back only what's missing. Add `--only blog` for one
   store, or `--replace` to also write over what's there, such as posts that were spoiled and not lost.
5. Open the site, the studio and a post with pictures.
6. Look at the studio's **People** page. Anyone removed since that night is back, so remove them
   again. Do the same for readers who asked to be forgotten.
7. After losing everything: sign in again, reconnect Claude and other apps, and reconnect Google Search.
8. Delete the Netlify token, and take these settings out of `.env`.

If this code is ever gone too, [age](https://age-encryption.org) 1.3 or later opens a file from the bucket:
`age --decrypt -i key.txt <file> | gunzip`.

## Choices that are hard to undo

| Choice                 | Why                                                                                                           | What I turned down                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Running on Netlify     | Functions already have the access they need. GitHub would need a token that opens my whole Netlify account.   | GitHub Actions, and Netlify's 15-minute functions, which the older free plan doesn't have |
| Cloudflare R2          | Free for this much, free to download, and it can lock files. It speaks S3, so moving only takes new settings. | A private GitHub repository, which can't forget old data                                  |
| age, with two keys     | A leaked setting can't open anything, and other tools can read it.                                            | One shared secret, kept on the site                                                       |
| A full copy each night | It's the simplest to restore, and the data is small.                                                          | Copying only what changed                                                                 |

## What it doesn't do

- **Settings aren't copied.** Keep Netlify's environment variables in your password manager.
- **Messages aren't either.** They go to my inbox and were never kept on the site.
- **A backup isn't one exact moment.** Entries are read over a few seconds, so two changed in between
  might not match.
- **GitHub's check can be hours late** when it's busy, or skipped, so it's set to run twice a day.
- **GitHub can pause its check** in a public repository after 60 days without activity. The site's
  own emails still work then.
