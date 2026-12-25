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
  <a href="#how-it-works">How it works</a> •
  <a href="#quick-start">Quick start</a> •
  <a href="#stack">Stack</a> •
  <a href="#development">Development</a> •
  <a href="#deploy">Deploy</a> •
  <a href="#docs">Docs</a>
</p>

<br>

<p align="center">
  <img src="assets/today.png" alt="Today: the session planned, the week and the watch" width="200" />
  <img src="assets/program.png" alt="Program: your goals and what you and the coach agreed on" width="200" />
  <img src="assets/trends.png" alt="Stats: how every figure moves, by activity, and the journal" width="200" />
  <img src="assets/me.png" alt="Me: the silhouette, the rank and the coach's check-up" width="200" />
</p>

<p align="center"><sub>Made-up data</sub></p>

The coach is Claude, in Claude Code. You talk to it from your phone, typing or dictating, with photos if you like.
It plans, adapts, and files what you say in a memory made to last for years. A web page puts it in order, one
question per screen: what now, where you are going, what happened, and who you are.

- **Any sport**: none is written in the code. Bouldering, swimming, judo or wheelchair racing, the coach creates the
  measures it needs.
- **Talk freely**: your habits, your body, your odd program, in any order. The coach sorts it, and what fits no box gets its
  own.
- **Where you are**: a silhouette in 3D shaped by your figures, a rank for your age and sex from Mortal to Zeus, your
  goals, and what the coach makes of it.
- **A session to follow**: each exercise with its pictures, sets, rest and your last time. Machine taken or a pain? Say it, and the session changes.
- **Life comes first**: a holiday, a wedding, the flu, no energy on Friday. Say it in passing: sessions pause, lighten or move, before and after too.
- **Is it working?** One glance tells whether you are getting closer to your goal, from what you did and what it gave. When nothing moves, the coach questions the plan, not you.
- **Grounded in evidence**: advice starts from [about 500 papers](knowledge/README.md), mostly meta-analyses, each with its dose, its limits and how sure it is, then follows what works for you. It comes
  with the repository: every new coach starts with all of it.
- **Nothing to fill in**: a planned session you say nothing about is done, and food you say nothing about is unknown.
- **Your watch comes along**: Garmin connects in two minutes, with every past activity, sleep and recovery. Other
  sources can be added beside it.
- **In your language**: French by default, or English.
- **Yours**: one installation per person, encrypted backups, full export, real deletion.

## How it works

```mermaid
flowchart LR
  you([You]) -- talk --> coach[Claude Code<br/>the coach]
  coach -- bin/coach --> api[Coach server]
  watch[Garmin, other sources] --> api
  api <--> db[(Postgres)]
  api --> page[Your page]
  you -- look --> page
```

The same repository, opened in Claude Code, serves two purposes. `COACH_URL` decides:

| `COACH_URL` | The session |
|---|---|
| Set | Claude is the coach, and every message goes into the memory |
| Missing | Claude works on the code, and nothing is recorded |

## Quick start

Node 22.18 or later, nothing else: the database is built in.

```bash
npm ci && npm run build
COACH_TOKEN=$(openssl rand -hex 32) COACH_PASSWORD="twelve characters or more" npm start   # http://localhost:8080
```

The data goes to `data/`, never to git.

## Stack

| Layer | Choice |
|---|---|
| Coach | Claude Code: `CLAUDE.md`, hooks and an MCP server in one file, `bin/coach` |
| Server | Node, TypeScript, Hono, zod |
| Page | React, Vite, installable on the phone |
| Database | Postgres, or PGlite inside the server |
| Sources | Garmin Connect, official read-only API |
| Hosting | Vercel and Neon, free plans, or Docker at home |

## Development

| Command | What it does |
|---|---|
| `npm run typecheck` | types, and the words missing in a language |
| `npm test` | every test, on a database in memory |
| `npm run build` | the page, in `dist/` |
| `npm run dev:web` | the page with live reload |

[docs/architecture.md](docs/architecture.md) says what is where, and how to add a source or a language.

## Deploy

[docs/hosting.md](docs/hosting.md) goes step by step: Vercel and Neon without a bank card, or any machine with Docker
or Node. Every push to `main` is deployed.

| Variable | |
|---|---|
| `COACH_TOKEN` | The coach's key, 32 characters or more. Also encrypts the keys of the sources |
| `COACH_PASSWORD` | The password of the page, 12 characters or more |
| `DATABASE_URL` | A Postgres. Without it, the database is in the `COACH_DATA` folder, `data` by default |
| `PORT` | 8080 by default |
| `COACH_CLIENT_IP_HEADER` | Behind a proxy: the header **it writes itself** with the visitor's address |

## Docs

| | |
|---|---|
| **[Hosting](docs/hosting.md)** | Put it online, talk to the coach, back up |
| [Garmin](docs/garmin.md) | Connect the watch, what comes in, what does not |
| [Architecture](docs/architecture.md) | The code, its modules, how to extend it |
| [Specification](docs/spec-v1.md) | What the platform does and why |
| [Time](docs/time.md) | Today, tomorrow, and what silence means |
| [Decisions](docs/decisions.md) | Decided, still open, known limits |
| [Vision](docs/vision.md), [user journeys](docs/user-journeys.md) | What we want, and the moments of use |
| [Memory](docs/memory.md), [data model](docs/data-model.md), [Claude Code](docs/claude-code.md), [AI access](docs/ai-access.md), [plan](docs/plan-v1.md) | Design notes |
