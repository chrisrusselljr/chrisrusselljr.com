# Who can sign in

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

| Who        | Can do                                                               |
| ---------- | -------------------------------------------------------------------- |
| **Me**     | Everything, and I alone decide who gets in and what apps may publish |
| **Admin**  | Write, publish, and look after the guestbook and replies             |
| **Writer** | Write drafts, and see everything, but not change the public site     |

- **My password** (`GUESTBOOK_KEY`) signs me in until I've used a passkey. Then I turn it off at
  `/studio/account/`, and there's nothing left to guess. A passkey can turn it back on.
- **If I lose every passkey,** I set a new `GUESTBOOK_KEY` in Netlify and deploy. It signs
  everyone out, disconnects every app, and works as my password again, so I can add a new passkey and
  remove the lost one. Two passkeys make this unlikely. For anyone else, I send a new link,
  which also disconnects their apps.
- **Old deploys** keep the code and key they were built with, at an address of their own. Using a new
  key ends what the old one signed there too. Deploys from before passkeys don't check that, so they
  have to be deleted in Netlify.
- **Each passkey can have a name,** such as "YubiKey", so I know which to remove if I lose one. Browsers
  don't always say what made a passkey, so I type it. Without a name, the account page shows its kind.
- **Apps** ask through [OAuth](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
  An app never gets more than the person who allowed it has, even if I change their role later.
- **Scripts and other agents** that can't use OAuth get an access token from `/studio/account/`. Each has
  a name, an end date and only the rights I tick. It's shown once, and what it does is recorded under
  its name.
- **Previews** have their own accounts and passkeys, so nobody let in to one is let in to the live site.
- **Why not a ready-made service?** They cost money for passkeys, need a database, or don't have them
  yet. [SimpleWebAuthn](https://simplewebauthn.dev) does the cryptography here, and the rest is a few
  files in `netlify/lib/accounts/`.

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
