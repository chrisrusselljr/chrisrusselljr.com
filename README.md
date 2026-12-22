# chrisrusselljr.com

My personal site. Static pages built with [Astro](https://astro.build), hosted on Netlify.

```sh
npm install
npm run dev      # local preview
npm run build    # output in dist/
```

- Home page words: `src/pages/index.astro`
- Guestbook: `src/pages/guestbook/` and `netlify/functions/guestbook.mts`
- Posts: add a Markdown file to `src/pages/blog/`
- Links, name and description: `src/config.ts`

## Guestbook

Notes are stored as JSON in Netlify Blobs. New ones stay hidden until they are approved at `/guestbook/review/`.
Set `GUESTBOOK_KEY` in the Netlify project's environment variables to choose the password for that page.
Previews use a separate set of notes.
