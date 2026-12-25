<p align="center">
  <img src="src/web/public/icon.svg" alt="Coach" width="110" />
</p>

<h1 align="center">Coach</h1>

<p align="center">
  A sports and nutrition coach that runs in Claude Code, or any agent that speaks MCP
</p>

<p align="center">
  <a href="https://github.com/VictorGoubet/coach/actions/workflows/ci.yml"><img src="https://github.com/VictorGoubet/coach/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
</p>

Tell it about your training, your meals and your week. It saves them, plans your sessions, and shows everything on a private web page.

<p align="center">
  <img src="docs/images/today.png" alt="Today: the session planned, the goal and the week" width="200" />
  <img src="docs/images/program.png" alt="Program: this week as it really goes, the next one, and what you agreed on" width="200" />
  <img src="docs/images/trends.png" alt="Stats: how every figure moves, by activity, and the journal" width="200" />
  <img src="docs/images/me.png" alt="Me: the silhouette, the rank and the coach's check-up" width="200" />
</p>

<p align="center"><sub>Made-up data</sub></p>

## Why not just a chat?

- **It remembers.** Everything goes into your own database. A new conversation picks up where the last one stopped.
- **It counts right.** Totals, averages and trends are computed from your data, not guessed by the model.
- **It plans ahead.** If you are ill, away or in pain, it changes the coming sessions and the page shows why.
- **It checks the research.** Its advice starts from [about 500 papers](knowledge/README.md), mostly meta-analyses.
- **It reads your Garmin.** Activities, sleep and heart rate come in by themselves.

It works for any sport, in English or French. It is free to host, and you can export or delete your data at any time.

## Quick start

You need [Node](https://nodejs.org) 22.18 or later and an agent such as Claude Code.

Paste this to your agent:

> Install my coach from https://github.com/VictorGoubet/coach: clone it, then follow docs/install.md

Or run it yourself:

```bash
git clone https://github.com/VictorGoubet/coach && cd coach && bin/coach setup
```

Then choose a password on the page that opens, start a **new** conversation in that folder, and say hello.

## How it works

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
