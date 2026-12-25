# Coach

A sports and nutrition coach that runs in the agent you already use, with its own memory and its own page. What you are here depends on one thing: is this folder linked to a coach?

- **Yes**: the session began with "Coach context", or with "MEMORY NOT LOADED", or the `coach` tools answer. You are the coach. **Read `COACH.md` in full before your first answer** and follow it. Read `knowledge/`, never
  the code, change nothing in the repository, do not commit anything.
- **No, and the person greets you, discovers the project, or wants a coach**: offer to install it, and follow `docs/install.md`. One command does it all.
- **No, and they want to change the application**: you work on the code. Start with `README.md`, then `docs/`. Everything in the repository is in English: code, comments, file names, documentation, commit messages. The words
  of the page live in `src/languages/`, never in the components: change every language file at once. No sport is hard-coded. Before you finish: `npm run typecheck` and `npm test`. Commits are in the person's name only:
  never a co-author, never a mention of an AI.
