# Settings

Only `GUESTBOOK_KEY` is needed. Everything else turns on something extra.

| Variable                   | What it does                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GUESTBOOK_KEY`            | My password, until I turn it off. It also signs what apps use, so keep it set. At least 12 characters.                |
| `RESEND_API_KEY`           | Lets the site email me. Without it, notes still post but messages can't be sent.                                      |
| `GOOGLE_SIGN_IN_ID`        | The client's ID from Google. Without it and the secret, nobody is offered a Google sign-in.                           |
| `GOOGLE_SIGN_IN_SECRET`    | That client's secret.                                                                                                 |
| `GOOGLE_SEARCH_KEY`        | A service account's JSON key, for Google Search without the growth page's button. Optional.                           |
| `ZERNIO_API_KEY`           | Reads my LinkedIn followers and impressions, once I've connected LinkedIn. Optional.                                  |
| `X_API_TOKEN`              | Reads my X followers and posts, once a day, for a few cents. Optional.                                                |
| `GITHUB_STATS_TOKEN`       | A token that can read my repositories' views and clones. Stars and followers work without it.                         |
| `FOOTFALL_URL`             | Where my [visit counter](stats.md#whole-visits) is. It needs all three of these.                                      |
| `FOOTFALL_SEND_KEY`        | Its key that can only send visits.                                                                                    |
| `FOOTFALL_OWNER_KEY`       | Its key that can read and change everything there.                                                                    |
| `BACKUP_ENDPOINT`          | Where [backups](backups.md) go, such as `https://<account>.r2.cloudflarestorage.com`. Backups need all five of these. |
| `BACKUP_BUCKET`            | The bucket's name.                                                                                                    |
| `BACKUP_ACCESS_KEY_ID`     | From a token that can only use that bucket.                                                                           |
| `BACKUP_SECRET_ACCESS_KEY` | That token's secret.                                                                                                  |
| `BACKUP_PUBLIC_KEY`        | Locks the backups. It starts with `age1`. The private key never goes here.                                            |

Set them in Netlify under **Project configuration > Environment variables**. New values take effect on
the next deploy.

The [Resend](https://resend.com) account must use the address in `src/config.ts`, because its free
sender can [only write to the account's owner](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain).
Give the key sending access only.
