# Coach (working name)

The memory and the tracking page of a personal sports and nutrition coach, for **any sport**. The coach is Claude, in
Claude Code: it reads and writes here with `bin/coach`. No sport is hard-coded.

- You talk to the coach from your phone, typing or dictating, with photos if you like.
- Everything you say is kept for years, and the page shows it.
- A Garmin watch connects in two minutes: activities, sleep and recovery come in by themselves.
- Free hosting, or at home. Everyone has their own installation and their own data.
- The page and the coach speak French by default, or English: the choice is on the page, **Me** ("Moi") screen.

**Status: 1.2, built and tested with made-up profiles.**

## Put it online
Follow **[docs/hosting.md](docs/hosting.md)**: Vercel and Neon (free, no card), or any machine with Docker or Node.

## Talk to the coach, or change the application
The same repository, opened in Claude Code, serves both. The environment variable `COACH_URL` decides:

| `COACH_URL` | The session |
|---|---|
| Set | Claude is the coach and every message goes into the journal |
| Missing | Claude works on the code and nothing is recorded. It says so at the start |

## Run it locally
Node 22.18 or later, nothing else: the database is built in.

```bash
npm ci && npm run build && npm test
```

```bash
COACH_TOKEN=$(openssl rand -hex 32) COACH_PASSWORD="twelve characters or more" npm start
```

The page is at http://localhost:8080. The data goes to `data/`, never to git.

## Settings
| Variable | |
|---|---|
| `COACH_TOKEN` | The coach's key, 32 characters or more. Also encrypts the Garmin key |
| `COACH_PASSWORD` | The password of the page, 12 characters or more |
| `DATABASE_URL` | A Postgres. Without it, the database is in the `COACH_DATA` folder (`data` by default) |
| `PORT` | 8080 by default |
| `COACH_CLIENT_IP_HEADER` | Behind a proxy: the header **it writes itself** with the visitor's address |

## What is where
| | |
|---|---|
| `src/server/store.ts` | Every read and write, silence rules included |
| `src/server/stats.ts` | The computations |
| `src/server/context.ts` | What the coach receives at the start of a session and with each message |
| `src/server/garmin.ts` | The watch |
| `src/server/api.ts` | The routes, and who may use them |
| `src/languages/` | The words of the page, one file per language |
| `src/web/` | The page |
| `CLAUDE.md` | The coach's way of being |
| `.claude/settings.json`, `.mcp.json` | The hooks and tools that load the memory and check that everything is noted |
| `bin/coach` | The link between a session and the platform, without dependencies. Node 22.21 or later |
| `test/` | The tests |

To add a language: copy `src/languages/en.ts`, translate it, and add it to `src/languages/index.ts`. The type check
says what is missing.

To run the tests on a real Postgres: `COACH_TEST_POSTGRES=postgres://…`, **an empty database, it is erased**, one test
file at a time.

## Notes
| Document | Content |
|---|---|
| **[hosting.md](docs/hosting.md)** | Hosting, session, backups |
| [garmin.md](docs/garmin.md) | Connect the watch, what comes in, what does not |
| [spec-v1.md](docs/spec-v1.md) | What the platform does and why |
| [time.md](docs/time.md) | Today, tomorrow, and what silence means |
| [decisions.md](docs/decisions.md) | Decided, still open, known limits |
| [vision.md](docs/vision.md), [user-journeys.md](docs/user-journeys.md) | What we want, and the moments of use |
| [memory.md](docs/memory.md), [data-model.md](docs/data-model.md), [claude-code.md](docs/claude-code.md), [ai-access.md](docs/ai-access.md), [plan-v1.md](docs/plan-v1.md) | Design notes |
