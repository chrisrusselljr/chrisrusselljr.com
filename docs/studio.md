# The writing studio

Claude writes the first draft, I finish it at `/studio/`, and it shows up as soon as I publish it.
Nothing needs to be rebuilt.

![The studio: writing on the left, and the page readers will see on the right](studio.png)

```mermaid
flowchart LR
  me([Chris]) -- signs in --> studio[Studio]
  claude([Claude]) -- "/mcp" --> drafts
  studio --> drafts[(Drafts<br/>private)]
  drafts -- I approve or publish --> published[(Published)]
  published --> blog[Blog, RSS and sitemap]
```

- **The editor** is [Tiptap](https://tiptap.dev): rich text on screen, plain Markdown underneath.
- **The preview** beside it is the site's own page, drawn with the site's own code, so it shows what
  readers will get.
- **Drafts** are kept in Netlify Blobs, not in this repository. Public pages can only read the
  published copies, so an unfinished post or its pictures can't leak.
- **Claude** connects through an [MCP](https://modelcontextprotocol.io) server on the site. It can
  read drafts, the guestbook, replies and visitor numbers. I tick what else it may do when it
  connects: write drafts, publish, or look after notes and replies. With all three it can do
  everything I do in the studio, except approve a post, decide who gets in, or see people's email
  addresses and what each reader did. If I tick it, my own
  can see who and what can get in, but not change it.
- **Claude can build a whole post.** It can use all the formatting that the editor has, and copy
  pictures and videos to the site from a file or a web address. Then it can look at the draft as
  readers will see it, see how its link looks when shared, check its links, compare it with the
  published post, and bring back an earlier version.
- **A post says whether it needs me.** A bar at the top of the editor says if changes are waiting, if
  everything is live, or if I've approved it. "See what changed" marks the differences from the live
  version, and the posts list starts with what needs me.
- **"Publish now" is one press.** It publishes what's on screen and nothing else. If the post changed in
  the meantime, it shows me what's new instead. "Undo" gives readers back what they had before.
- **Only I approve.** Claude can publish a post only after I choose "Approve for Claude to publish later"
  in the editor's menu, and any edit takes that away. So does undoing a publish. No tool can approve,
  and neither can anyone else I let in.
- **Search engines hear about it** when a post goes up. [IndexNow](https://www.indexnow.org) tells Bing and
  others, and Google gets the sitemap again once [it's connected](growth.md). Previews tell nobody.
- **Pictures that move** stay that way: GIF, and animated WebP and PNG.
- **Short videos** are MP4s of up to 20 MB, each with a poster, a description and maybe a caption. They
  play without sound and with controls, and wait to be started for anyone who asks for less motion.
- **A post can move.** Its old addresses lead to the new one for good, its replies come along, and RSS
  readers don't see it twice.
- **Deleting can be undone** for 30 days: drafts, notes and replies are set aside first, and Claude can
  bring them back. A picture or video can only be deleted when nothing uses it, and that's for good.
- **Working together:** Claude's changes appear while the post is open, with a note about what to look
  at. Earlier versions are kept, so either of us can change anything without losing the other's work.
- **Why not a ready-made CMS?** The ones that save to Git would put drafts in this public repository.
  The hosted ones, and [EmDash](https://github.com/emdash-cms/emdash), need a database or an account
  that a one-person blog doesn't.

| Risk                    | What stops it                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------- |
| Code hidden in a post   | HTML in posts is dropped, and links that run code are removed                       |
| Publishing unread words | Claude can only publish the exact version I approved                                |
| A video saying where    | Hidden details, such as the place it was filmed, are emptied out of it              |
| Overwriting newer edits | Every save names the version it started from, and is refused if there's a newer one |
| Claude's preview links  | Each opens one draft for half an hour, and stops when that Claude is disconnected   |
