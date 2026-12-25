<p align="center">
  <img src="src/web/public/icon.svg" alt="Coach" width="110" />
</p>

<h1 align="center">Coach</h1>

<p align="center">
  <strong>Your personal AI sports coach, built on science</strong>
</p>

<p align="center">
  <a href="https://github.com/VictorGoubet/coach/actions/workflows/ci.yml"><img src="https://github.com/VictorGoubet/coach/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
</p>

Coach turns the AI agent you already use, such as Claude Code or Codex, into a personal coach for sport and nutrition. It brings two things:

- **A coach's brain**: instructions that make your agent behave like a real coach, and a knowledge base drawn from [about 500 scientific papers](knowledge/README.md).
- **A coach's tools**: a database that remembers everything, a web page to see your plan and your progress, and a link to your watch.

**Why not just a chat?**

- **It remembers for years**, and keeps learning about you and your habits.
- **It adapts to your life.** When something comes up, say it in your own words and the plan changes.
- **It checks that the plan works**, and changes it with you when you stop improving.

<p align="center">
  <img src="docs/images/today.png" alt="Today's session, and how the goal is going" width="32%" />
  <img src="docs/images/program.png" alt="The week, with one session moved because of a late day at work" width="32%" />
  <img src="docs/images/progress.png" alt="Progress on the bench press over three months" width="32%" />
</p>

## Quick start

You need [Node](https://nodejs.org) 22.18 or later and an agent such as Claude Code. Hosting is free, on your own account.

Paste this to your agent:

> Install my coach from https://github.com/VictorGoubet/coach: clone it, then follow docs/install.md

Or run it yourself:

```bash
git clone https://github.com/VictorGoubet/coach && cd coach && bin/coach setup
```

Then choose a password on the page that opens, start a **new** conversation in that folder, and say hello.

## How it works

The brain is plain Markdown, starting with [COACH.md](COACH.md). The tools reach your agent through MCP.

<p align="center">
  <img src="docs/images/how-it-works.svg" alt="You talk to the coach. It checks its advice against the knowledge base and keeps everything in its memory, fed by your watch. Your page shows it." width="860" />
</p>

Node, TypeScript, Hono, React and Postgres, on Vercel and Neon or any machine with Docker.

## Docs

- [Install](docs/install.md), update, or host it elsewhere
- [Use it from your phone](docs/apps.md), the Claude app, Cursor or Codex
- [Connect a Garmin watch](docs/garmin.md)
- [Security and privacy](docs/security.md)
- [Backups](docs/backup.md)
- [How it handles dates and silence](docs/time.md)
- [Architecture](docs/architecture.md), to change the code
- [Design notes](docs/history/)

## License

[MIT](LICENSE)
