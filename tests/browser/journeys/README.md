# Journeys

Everything a person or an AI agent can come to the site to do, and the test that does it. A journey
goes from start to finish the way a visitor would, using only what the page or the answer says.
If you add something to the site, add its journey here.

| Who                               | What they do                                                                               | Test                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Reader with a shared link         | Sees what it is and who wrote it, reads, looks up the author, reads another post           | [reader](reader.spec.ts)                                         |
|                                   | Shares the post, or replies to it                                                          | [look](../look.spec.ts), [post-replies](../post-replies.spec.ts) |
| Someone curious about the work    | Goes from the home page to a post, or follows by RSS                                       | [reader](reader.spec.ts)                                         |
|                                   | Goes from the home page to a project, and on to its code and the post about it             | [projects](projects.spec.ts)                                     |
| Someone with a broken link        | Is told, and gets a way out                                                                | [reader](reader.spec.ts)                                         |
| Someone who blocks storage        | Uses the site as usual                                                                     | [reader](reader.spec.ts)                                         |
| Someone who'd rather not count    | Turns the visitor count off                                                                | [stats](../stats.spec.ts)                                        |
| Someone new                       | Is asked whether I can remember them, says yes or no, and can undo it                      | [readers](../readers.spec.ts)                                    |
| Someone who wants new posts       | Leaves an email address                                                                    | [readers](../readers.spec.ts)                                    |
| Someone who wants to work with me | Sees who I am without scrolling, reads the resume, and gets in touch                       | [visitor](visitor.spec.ts)                                       |
| Guest                             | Signs the guestbook, or rewords a note that was turned away                                | [site](../site.spec.ts), [visitor](visitor.spec.ts)              |
|                                   | Signs in with Google and stays signed in, whether or not they said yes to being remembered | [google](../google.spec.ts)                                      |
|                                   | Deletes a note or a reply they wrote while signed in                                       | [google](../google.spec.ts)                                      |
| Anyone on a poor connection       | Sees that something is sending, sends it once, and loses nothing                           | [visitor](visitor.spec.ts)                                       |
| Anyone who reaches a limit        | Is told when to come back, and keeps their text                                            | [visitor](visitor.spec.ts)                                       |
| Someone using a keyboard          | Skips the menu, signs the guestbook, and keeps their place                                 | [access](access.spec.ts)                                         |
| Someone using a screen reader     | Finds the parts of every page, and hears what happened                                     | [access](access.spec.ts)                                         |
| Anyone on any size of screen      | Gets a menu and a footer that line up, and never scrolls sideways                          | [sizes](sizes.spec.ts)                                           |
| Someone with a slow phone         | Sees the main content within 2.5 seconds, and nothing jumps                                | [speed](../../speed/speed.spec.ts)                               |
| Someone who asks for less motion  | Starts a post's video when they like, and it plays without sound                           | [moving](../moving.spec.ts)                                      |
| Me                                | Signs in, after a wrong password, too many tries or a lost connection                      | [owner](owner.spec.ts)                                           |
|                                   | Comes back to the same page when a sign-in runs out, and signs out                         | [owner](owner.spec.ts)                                           |
|                                   | Writes, previews and publishes, and loses nothing when offline or when Claude saves first  | [studio](../studio.spec.ts), [owner](owner.spec.ts)              |
|                                   | Sees that a draft needs me and what changed, publishes it, and undoes that                 | [needs-you](../needs-you.spec.ts)                                |
|                                   | Approves a version for Claude to publish, or takes a post down                             | [needs-you](../needs-you.spec.ts)                                |
|                                   | Moves a post to a new address                                                              | [moving](../moving.spec.ts)                                      |
|                                   | Deletes notes and replies, blocks an agent, and closes replies                             | [site](../site.spec.ts), [replies](../replies.spec.ts)           |
|                                   | Sees who's waiting for an answer, fixes a suggested reply, and sends it                    | [replies](../replies.spec.ts)                                    |
|                                   | Sees who's reading                                                                         | [stats](../stats.spec.ts)                                        |
|                                   | Sees how the audience grows, and adds numbers from elsewhere                               | [growth](../growth.spec.ts)                                      |
|                                   | Plans a launch, copies its links and posts, and sees who came from each place and tried it | [launches](../launches.spec.ts)                                  |
|                                   | Picks from a dropdown that opens beside its box, never over it                             | [dropdowns](../dropdowns.spec.ts)                                |
|                                   | Looks up what one reader or AI agent did, and deletes a reader                             | [readers](../readers.spec.ts)                                    |
|                                   | Finds who left an email address with a note or a reply                                     | [contacts](../contacts.spec.ts)                                  |
|                                   | Signs in with the password, adds a passkey, and turns the password off, and back on        | [people](people.spec.ts)                                         |
|                                   | Names a passkey, and clears its name                                                       | [people](people.spec.ts)                                         |
|                                   | Gets around the studio on a phone, from its menu                                           | [people](people.spec.ts)                                         |
|                                   | Makes an access token for a script, uses it, and deletes it                                | [people](people.spec.ts)                                         |
|                                   | Invites someone, changes what they can do, sees what they did, and removes them            | [people](people.spec.ts)                                         |
| Someone I invite                  | Opens the link, makes a passkey, and writes a draft that only others can publish           | [people](people.spec.ts)                                         |
|                                   | Is turned away once removed, and so is anyone who finds the used link                      | [people](people.spec.ts)                                         |
| My own Claude                     | Gets connected, drafts a post, edits it while I watch, and is disconnected                 | [claude](claude.spec.ts)                                         |
|                                   | Adds a picture with a caption, and checks the draft in a browser that never signed in      | [claude](claude.spec.ts)                                         |
| AI agent that's new here          | Finds the guide, reads the resume and a post, gets a token, replies, and writes in         | [agent](agent.spec.ts)                                           |
|                                   | Tries things the wrong way, and is told the right way                                      | [agent](agent.spec.ts)                                           |
|                                   | Finds the MCP server by itself, and uses it                                                | [agent](agent.spec.ts)                                           |

Safari can't take the ones that need me to sign in: it won't keep a secure cookie from
`http://localhost`. No test sends a real email or touches the live site.
