# {{name}}

My personal site, with a blog, a guestbook and a way for AI agents to read it. Built with
[Astro](https://astro.build), and hosted on [Netlify](https://www.netlify.com).

Made from [chrisrusselljr.com](https://github.com/chrisrusselljr/chrisrusselljr.com), whose
[docs](https://github.com/chrisrusselljr/chrisrusselljr.com#readme) explain how everything works. Its
code is under the MIT license, so keep the `LICENSE` file.

## Make it yours

| What                                         | Where                     |
| -------------------------------------------- | ------------------------- |
| Name, address, job, links and search results | `src/config.ts`           |
| Words and photo on the home page             | `src/home.ts`             |
| Projects                                     | `src/projects.ts`         |
| Resume                                       | `public/resume.json`      |
| Photo, and the picture for link previews     | `public/images/`          |
| Icons                                        | `public/`                 |
| Colors and type                              | `src/styles/global.css`   |
| Example posts                                | `src/pages/blog/`         |
| What the site keeps about visitors           | `src/pages/privacy.astro` |

Read the privacy page before you go live. It makes promises in your name, and they're true for as long as
you don't add other trackers or services.

If you delete an example post, take it out of `src/file-posts.ts` too. The tests open three of these
posts, so they need three files there.

## Run it

Needs Node 22.23 or later.

```sh
npm install
npm run dev            # the whole site, with local storage
npm run check          # formatting and types
npm test               # the API
npm run test:browser   # the main flows, after a one-time `npx playwright install`
npm run build          # output in dist/
```

To sign in to the studio on your computer, start it with a password of at least 12 characters:
`GUESTBOOK_KEY="any long password" npm run dev`, then open `/studio/`.

## Put it online

1. Push this to a GitHub repository of your own.
2. In Netlify, choose **Add new project > Import an existing project** and pick the repository. The
   build settings are already in `netlify.toml`.
3. Under **Project configuration > Environment variables**, add the settings below, then deploy again.
4. Make sure `SITE` in `src/config.ts` is the address people will use. You can only sign in there.
5. Open `/studio/`, sign in with your password and add a passkey.

| Variable         | What it does                                                                                                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GUESTBOOK_KEY`  | Your password for the studio, at least 12 characters. Without it, nobody can sign in.                                                                                                          |
| `RESEND_API_KEY` | Optional. Lets the site email you. Without it, notes still post, but the message form can't send.                                                                                              |
| `BACKUP_…`       | Optional. A locked copy of the site's data every night, with another company. The [backup guide](https://github.com/chrisrusselljr/chrisrusselljr.com/blob/main/docs/backups.md) has all five. |

For email, make a free [Resend](https://resend.com) account with the same address as `EMAIL` in
`src/config.ts`. Its free sender only writes to the account's owner.
