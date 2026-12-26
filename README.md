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

Coach turns the AI agent you already use into your sports and nutrition coach. You talk to it in your usual chat: Claude Code, Codex or another. It brings three things:

- **A coach**: instructions that teach your agent the job and, most of all, a knowledge base drawn from [about 500 scientific papers](knowledge/README.md).
- **Tools for the coach**: a database it uses as a notebook, so nothing is lost across conversations and years, and your real data from your devices (Garmin for now). Your sessions, sleep and heart rate sync by themselves.
- **A dashboard for you**: today's session step by step, your plan and what changed in it, what you eat next to your targets, your progress, your full history, a check-up of your body, and everything the coach knows about you, which you can correct. It works on your phone too.

<p align="center">
  <img src="docs/images/today.png" alt="What the coach decided this morning, and today's session" width="24%" />
  <img src="docs/images/program.png" alt="The week, with one session moved because of a late day at work" width="24%" />
  <img src="docs/images/nutrition.png" alt="What was eaten today, next to the targets" width="24%" />
  <img src="docs/images/progress.png" alt="Progress on the bench press over three months" width="24%" />
</p>

## Quick start

You need [Node](https://nodejs.org) 22.18 or later and an agent such as Claude Code. Hosting is free, on your own account.

Paste this to your agent:

> Install my coach from https://github.com/VictorGoubet/coach: clone it, then follow docs/install.md

Or run it yourself:

```bash
git clone https://github.com/VictorGoubet/coach && cd coach && bin/coach setup
```

Then choose a password on the page that opens, start a **new** conversation in that folder, and say hello. Your coach leads a first meeting, eight subjects one by one, then builds your program with you.

## How it works

The coach is plain Markdown, starting with [COACH.md](COACH.md). It uses its tools through MCP.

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
