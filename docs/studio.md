# The writing studio

Claude writes the first draft, I finish it at `/studio/`, and it shows up as soon as I publish it.
Nothing needs to be rebuilt.

![The studio: writing on the left, and the page readers will see on the right](studio.png)

```mermaid
flowchart LR
  me([Chris]) -- signs in --> studio[Studio]
  claude([Claude]) -- "/mcp" --> drafts
  studio --> drafts[(Drafts<br/>private)]
  drafts -- publish --> published[(Published)]
  published --> blog[Blog, RSS and sitemap]
```

- **The editor** is [Tiptap](https://tiptap.dev): rich text on screen, plain Markdown underneath.
- **The preview** beside it is the site's own page, drawn with the site's own code, so it shows what
  readers will get.
- **Drafts** are kept in Netlify Blobs, not in this repository. Public pages can only read the
  published copies, so an unfinished post or its pictures can't leak.
- **Claude** connects through an [MCP](https://modelcontextprotocol.io) server on the site. It can read
  drafts, the guestbook, replies and visitor numbers. I tick what else it may do when it connects:
  write drafts, publish, or look after notes and replies. With all three it can do everything I do in
  the studio, except decide who gets in. If I tick it, my own can see who and what can get in, but
  not change it.
- **Claude can build a whole post.** It can use all the formatting that the editor has, and copy
  pictures to the site from a file or a web address. Then it can look at the draft as readers will
  see it, see how its link looks when shared, check its links, compare it with the published post,
  and bring back an earlier version.
- **Deleting can be undone** for 30 days: drafts, notes and replies are set aside first, and Claude can
  bring them back. A picture can only be deleted when nothing uses it, and that's for good.
- **Working together:** Claude's changes appear while the post is open, with a note about what to look
  at. Earlier versions are kept, so either of us can change anything without losing the other's work.
- **Why not a ready-made CMS?** The ones that save to Git would put drafts in this public repository.
  The hosted ones, and [EmDash](https://github.com/emdash-cms/emdash), need a database or an account
  that a one-person blog doesn't.

| Risk                    | What stops it                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------- |
| Code hidden in a post   | HTML in posts is dropped, and links that run code are removed                       |
| Overwriting newer edits | Every save names the version it started from, and is refused if there's a newer one |
| Claude's preview links  | Each opens one draft for half an hour, and stops when that Claude is disconnected   |
