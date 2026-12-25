# Install

One command puts your coach online on Vercel, with its free database. You need [Node](https://nodejs.org) 22.18 or later.

```bash
git clone https://github.com/VictorGoubet/coach && cd coach && bin/coach setup
```

It has you sign in to Vercel and accept the terms of the database (Neon), creates everything, then opens your page: **choose your password there**. Then open a **new** conversation in this folder, with Claude Code or [another tool](apps.md), and say hello.

If it stops, read the last line, then run it again: it goes on from there.

## If you are the agent doing it
1. Clone the repository somewhere lasting, such as the home or documents folder: it is where the person will talk to their coach. Then run `bin/coach setup` in it.
2. **If it asks which Vercel space**, only the person can answer: show them the list, then run `bin/coach setup --team <name>`. Never decide for them.
3. **Signing in** prints a link and waits: give it to them right away, and leave the command running.
4. **Neon's terms**, if it stops there: give them the link shown: they read and accept, then you run the same command again.
5. The page opens on their screen to choose a password. **Never ask for it, never read `.coach/`.** If no browser opened, give them the link: it works once.
6. Finish with one sentence: open a new conversation in this folder, and say hello.

## Later
| | |
|---|---|
| Get the latest version | `git pull && bin/coach setup` |
| Forgot the password | `bin/coach open` |
| Use another computer | Clone, then `bin/coach connect https://….vercel.app`. The key is on your page, in the settings |
| The page on the phone | Open its address, sign in, "Add to Home Screen" |
| Be asked how it went | On the page, settings, "Reminders" ("Rappels"). On an iPhone, add the page to the home screen first |
| Connect a watch | [garmin.md](garmin.md) |
| Nightly copies | [backup.md](backup.md) |

The free database holds 1 GB: years of text and about 1,000 photos.

## Somewhere else than Vercel
The server is one Node process. With `DATABASE_URL` it uses that Postgres, without it the database is in a folder.

```bash
echo "COACH_TOKEN=$(openssl rand -hex 32)" > .env
```

```bash
docker build -t coach . && docker run -d --name coach --restart unless-stopped -p 127.0.0.1:8080:8080 -v coach-data:/data --env-file .env -e COACH_CLIENT_IP_HEADER=X-Forwarded-For coach
```

Then `bin/coach connect http://localhost:8080`, with the key from `.env`, and `bin/coach open`. To try it without Docker: `npm ci && npm run build`, then `node --env-file=.env src/server/index.ts`.

To reach it from your phone it needs a public HTTPS address. The simplest is Tailscale Funnel, free: `tailscale funnel --bg 8080`. Do not open a port on your router.

| Variable | |
|---|---|
| `COACH_TOKEN` | The coach's key, 32 characters or more. Also encrypts the keys of the watch |
| `COACH_PASSWORD` | Optional: a first password for the page, 12 characters or more, instead of choosing it there |
| `DATABASE_URL` | A Postgres. Without it, the database is in the `COACH_DATA` folder, `data` by default |
| `PORT` | 8080 by default |
| `COACH_CLIENT_IP_HEADER` | Behind a proxy: the header **it writes itself** with the visitor's address. Without it, a stranger who tries passwords can lock you out for 15 minutes |
