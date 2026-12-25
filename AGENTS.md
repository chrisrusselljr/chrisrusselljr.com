# Working in this repository

For people and AI agents. The [README](README.md) says what each folder is for.

## Commands

```sh
npm run dev                          # the whole site, at http://localhost:4321
npm run check                        # formatting and types
npm run format                       # fixes the formatting
npm test                             # the API
node --test tests/stats.test.ts      # one file of it
npm run test:browser -- stats        # the browser tests with "stats" in their file's name
```

Run `npm run check` and `npm test` before you call something done, and the browser tests for any page you
changed. Every test uses throwaway data on this computer.

## Where code goes

- **By subject, not by kind.** Rules about comments go in `netlify/lib/comments/`. There's no `utils/`.
- **Functions stay short.** A file in `netlify/functions/` checks the request and answers it. The rules
  are in `netlify/lib/`, where tests and Claude's tools use them too.
- **The studio's API is one function,** `netlify/functions/studio.mts`, because each function has a slow
  start of its own. A new part of it is a file in `netlify/lib/studio-api/` and a line in that function.
- **`src/lib/` runs anywhere, and `src/scripts/` only in a browser.** The studio's own browser code is in
  `src/studio/`, with a folder for each of its bigger pages.
- **Look for a shared piece first:** `openStore` for storage, `Fixable` for a mistake that someone can
  fix, `reply` and `fail` for answers, and `days.ts` for dates.

## Rules

- What the owner can do in the studio, Claude's tools can do too. The exceptions are approving a post and
  changing who gets in.
- Only what's published is public. Drafts, email addresses and readers never reach a public page, a log
  or an error message.
- Check what comes from outside with Zod where it enters. Give every call to another service a time limit.
- Saves name the version they replace, so that nobody overwrites anybody.
- Stored data outlives the code that wrote it. Keep reading its older shapes.
- Never put a secret or a real person's data in code, tests or a pull request.
- Name a GitHub Action by its commit, with the version after it, because a tag can be moved to other code.
- A bug fix starts with a test that fails because of the bug. Never skip or loosen a test to get a pass.

## Words

Comments, docs and messages are short and plain, and say why. On the site, "I" is its owner. Never make
up a fact about them.

## Pull requests

Work on a branch. Show before and after pictures for anything that looks different, on a phone and on a
desktop, in light and dark. Fix the docs that a change makes wrong in the same pull request. Its owner
merges, and merging to `main` puts it online.
