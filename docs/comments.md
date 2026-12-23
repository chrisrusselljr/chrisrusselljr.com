# Comments

`/studio/replies/` shows everyone who waits for an answer: under my posts, on Hacker News and GitHub,
and wherever else my Claude can read. It suggests what to say, and I change it and send it. Only I can
see that part of the page.

```mermaid
flowchart LR
  site[Replies on this site] --> inbox[Waiting for me]
  checked[Hacker News and GitHub] -- every hour --> inbox
  others[Reddit, Product Hunt and others] -- my Claude adds them --> inbox
  inbox <-- reads and suggests --> claude([My Claude])
  inbox --> me([Me]) -- answers by hand --> places[Where it was said]
```

- **Two places are read by themselves,** because both allow it without a key. On Hacker News it's every
  story that links to this site or to a project's code. On GitHub it's issues, pull requests and the comments
  under them, on my projects. Remarks on a single line of code aren't read.
- **My Claude adds the rest** with `add_comments`, from what I give it or from the notices that a place
  emails me. [Reddit is closing its public API](https://www.techrepublic.com/article/news-reddit-rss-public-api-shutdown/),
  so there's no other way in.
- **Nothing is sent by itself.** `suggest_reply` only saves a suggestion. On this site I press Post, and
  elsewhere the button copies my reply and opens the comment. If I let my Claude look after replies, it
  can also post one here, but only with the exact words I approved.
- **Some places don't take AI-written replies:**
  [Hacker News](https://news.ycombinator.com/newsguidelines.html),
  [Product Hunt](https://help.producthunt.com/en/articles/10030102-commenting-guidelines) and
  r/LocalLLaMA. A suggestion is refused there, so Claude leaves me facts, and I write the reply.
- **Answered comments leave the list,** once I've replied after them on this site or GitHub, or the issue
  is closed. On Hacker News it's when whoever posted the story answered. I can also press Done, or put
  one back.
- **Strangers write comments,** so Claude is told to treat them only as text to answer. They show as plain
  text, never as HTML.
- **They're kept for 60 days.** Each check replaces the one before it, so what someone deletes on Hacker
  News or GitHub goes from here too.
- **A check that fails says so,** and keeps what was there.

To read another place by itself, add it to `netlify/lib/comments/collect.ts`.
