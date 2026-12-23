# Signing in with Google

A guest or a reader can use their Google name instead of typing one. It's off until you set it up.

```mermaid
flowchart LR
  visitor([Visitor]) -- Continue with Google --> google[Google]
  google -- a code that works once --> site[Site]
  site -- swaps it for a name and email --> google
  site -- signed cookie --> visitor
  visitor -- note or reply --> page[Shown with their Google name]
```

- **It's apart from the studio.** A visitor's sign-in has its own cookie and its own kind of token, so it
  can't open the studio, even with my own email address.
- **People stay signed in until they sign out,** and the text beside the button says so. The name, email
  and picture stay in a cookie in their browser, which scripts can't read. It lasts a year and is renewed
  about once a week when they visit, because browsers don't keep a cookie much longer than that. A sign-in
  from when the privacy page said 30 days still ends after 30 days.
- **Nothing is stored on the site** until someone posts or says yes to being remembered.
- **Visitors' pages load nothing from Google.** The button is a link, and the server does the rest. Their
  own picture in the menu comes by way of this site. Only the studio loads the pictures of people who
  linked their account from Google.
- **It fills in what they'd type.** Being signed in shows in the menu on every page, with a way to sign
  out. The message form and the signup for new posts start with their name and email, which they can
  change.
- **Signing in isn't a yes to being remembered.** Only the notice asks that:

  | Their answer to the notice               | Signed in until they sign out | Visits kept | Google account linked |
  | ---------------------------------------- | ----------------------------- | ----------- | --------------------- |
  | Yes                                      | Yes                           | Yes         | Yes                   |
  | Yes, from before the notice named Google | Yes                           | Yes         | Only if it was before |
  | No, or none yet                          | Yes                           | No          | No                    |

  If someone signs in where the history belongs to another account, this browser lets go of that history
  and the notice asks again. [Who's reading](stats.md) has the rest.

- **People can delete what they wrote** while they're signed in. Google's number for their account says
  what's theirs. It's kept apart from the note or reply. Only someone who links their account sees it, in
  the copy of what's kept about them.
- **It doesn't prove who someone is,** because a Google account can have any name. An account with my name
  is turned away unless it has my address too.

## Turn it on

1. Make a client of the type **Web application** in the
   [Google Auth Platform](https://console.cloud.google.com/auth/clients). Its authorized redirect URI is
   the site's address followed by `/api/visitor/google/done`. For [Google Search's numbers](growth.md), add
   the one ending in `/studio/growth/` too. A preview needs its own address there too.
2. Set the audience to **In production**, or only people on the test list can sign in.
3. In Netlify, add the client's ID as `GOOGLE_SIGN_IN_ID` and its secret as `GOOGLE_SIGN_IN_SECRET`, then
   deploy again. Without both, there's no button.
