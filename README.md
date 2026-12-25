<p align="center">
  <img src="src/web/public/icon.svg" alt="Coach" width="110" />
</p>

<h1 align="center">Coach</h1>

<p align="center">
  <strong>An AI sports and nutrition coach that remembers everything, for any sport</strong>
</p>

<p align="center">
  <em>You talk, it notes, the page shows. Your data stays yours</em>
</p>

<p align="center">
  <a href="https://github.com/VictorGoubet/coach/actions/workflows/ci.yml"><img src="https://github.com/VictorGoubet/coach/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
</p>

<p align="center">
  <img src="docs/images/today.png" alt="Today: the session planned, the goal and the week" width="200" />
  <img src="docs/images/program.png" alt="Program: this week as it really goes, the next one, and what you agreed on" width="200" />
  <img src="docs/images/trends.png" alt="Stats: how every figure moves, by activity, and the journal" width="200" />
  <img src="docs/images/me.png" alt="Me: the silhouette, the rank and the coach's check-up" width="200" />
</p>

<p align="center"><sub>Made-up data</sub></p>

A chat forgets you, and an app makes you fill in forms. Coach does neither: talk to it as to a friend, in Claude Code or any agent that speaks MCP.

> **You**: did my push day, bench at 65 this time. Shoulder pulls a bit. Oh, and I'm away for a wedding from the 12th to the 15th
>
> **Coach**: Noted, 65 is a first. I took the overhead press out on Thursday and we'll see how the shoulder is. For the wedding, one short session on the 11th, then nothing until the 16th.

The session, the load, the pain and the trip are saved, the coming weeks change, and your page shows it all.

## Quick start

Give this to your agent (Claude Code, Codex, Cursor…):

> Install my coach from https://github.com/VictorGoubet/coach: clone it, then follow docs/install.md

Or run it yourself:

```bash
git clone https://github.com/VictorGoubet/coach && cd coach && bin/coach setup
```

Choose a password on the page that opens, start a **new** conversation in that folder, and say **hello**.

More: **[Install](docs/install.md)**, to update it or host it elsewhere, and **[Talk to your coach](docs/apps.md)**, from your phone or another app.

## What it does

- **Any sport**: bouldering, judo, wheelchair racing. It creates the measures it needs.
- **Nothing to fill in**: talk in any order, it sorts.
- **Life comes first**: a wedding, the flu, a bad week, and your sessions change.
- **Is it working?** When nothing moves, it questions the plan, not you.
- **Grounded in evidence**: [about 500 papers](knowledge/README.md), mostly meta-analyses.
- **Your watch comes along**: Garmin, with all your history.
- **Yours**: your own installation, full export, real deletion.

## How it works

<p align="center">
  <img src="docs/images/how-it-works.svg" alt="You talk to the coach. It checks its advice against the knowledge base and keeps everything in its memory, fed by your watch. Your page shows it." width="860" />
</p>

Node, TypeScript, Hono, React and Postgres, on Vercel and Neon or any machine with Docker.

## Docs

| | |
|---|---|
| **[Install](docs/install.md)** | Put it online, update it, host it elsewhere |
| **[Talk to your coach](docs/apps.md)** | On the phone, in the Claude app, Cursor, Codex and others |
| [Garmin](docs/garmin.md) | Connect the watch, what comes in |
| [Security and privacy](docs/security.md) | Who can see what, a lost phone |
| [Backups](docs/backup.md) | Copies, and how to restore them |
| [Time and silence](docs/time.md) | Today, tomorrow, and what saying nothing means |
| [Knowledge](knowledge/README.md) | What the advice rests on |
| [Architecture](docs/architecture.md) | The code, its modules, how to develop and extend it |
| [Contributing](.github/CONTRIBUTING.md) | Report a problem, suggest a change |
| [Design notes](docs/history/) | How it was thought out: vision, decisions, first specification |

## License

[MIT](LICENSE)
