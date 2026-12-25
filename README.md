<p align="center">
  <img src="src/web/public/icon.svg" alt="Coach" width="110" />
</p>

<h1 align="center">Coach</h1>

<p align="center">
  <strong>A personal sports and nutrition coach that remembers everything, for any sport</strong>
</p>

<p align="center">
  <em>You talk, it notes, the page shows. Free to host, your data stays yours</em>
</p>

<p align="center">
  <img src="assets/today.png" alt="Today: the session planned, the week and the watch" width="200" />
  <img src="assets/program.png" alt="Program: your goals and what you and the coach agreed on" width="200" />
  <img src="assets/trends.png" alt="Stats: how every figure moves, by activity, and the journal" width="200" />
  <img src="assets/me.png" alt="Me: the silhouette, the rank and the coach's check-up" width="200" />
</p>

<p align="center"><sub>Made-up data</sub></p>

You talk to it as to a friend, typing or dictating, in the agent you already use. It plans, adapts, and remembers for years. Your page shows the rest: what now, where you are going, what happened, and who you are.

## Install

Give this to your agent (Claude Code, Codex, Cursor…):

> Install my coach from https://github.com/VictorGoubet/coach: clone it, then follow docs/install.md

Or do it yourself. Free, no bank card, a few minutes:

```bash
git clone https://github.com/VictorGoubet/coach && cd coach && bin/coach setup
```

Your page opens to choose a password. Then open a **new** conversation in that folder and say **hello**: your coach introduces itself and takes it from there.

## What it does

- **Any sport**: none is written in the code. Bouldering, judo or wheelchair racing, it creates the measures it needs.
- **Nothing to fill in**: talk in any order, it sorts. A planned session you say nothing about is done, food you say nothing about is unknown.
- **Life comes first**: a wedding, the flu, no energy on Friday, and the sessions around it change.
- **Is it working?** It compares what you did with what it gave. When nothing moves, it questions the plan, not you.
- **Grounded in evidence**: [about 500 papers](knowledge/README.md), mostly meta-analyses, with doses and how sure they are. Every new coach has them.
- **Your watch comes along**: Garmin, with every past activity, sleep and recovery.
- **Yours**: your own installation, full export, real deletion. In English or French.

## How it works

```mermaid
flowchart LR
  you([You]) -- talk --> coach[Your agent<br/>the coach]
  coach -- tools --> api[Your server]
  watch[Garmin] --> api
  api <--> db[(Postgres)]
  api --> page[Your page]
  you -- look --> page
```

Node, TypeScript, Hono, React and Postgres, on the free plans of Vercel and Neon, or any machine with Docker.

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
| [Design notes](docs/history/) | How it was thought out: vision, decisions, first specification |
