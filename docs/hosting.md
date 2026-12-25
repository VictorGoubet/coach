# Hosting

Two ways, with the same code and the same data. **Each person has their own installation**: do not share yours,
the password gives access to everything.

| | A. Vercel and Neon | B. Your own machine |
|---|---|---|
| Price | €0, no bank card | €0, plus electricity |
| You need | A GitHub account | A machine that is always on, with Docker |
| For whom | Almost everyone | Those who want to keep their data at home |

Use **personal** accounts, not your employer's (see [ai-access.md](ai-access.md)).

## 1. Two settings to prepare
`COACH_TOKEN` is the coach's key:

```bash
openssl rand -hex 32
```

`COACH_PASSWORD` is the password of the page: 12 characters or more. Keep both in a password manager.

## 2. The repository, private
It must be on your personal GitHub account, and **private**. From a copy on your computer:

```bash
git init -b main && git add -A && git commit -m "Coach"
```

```bash
gh repo create coach --private --source . --push
```

## 3A. Vercel and Neon
1. On https://vercel.com, sign in with GitHub, **Hobby** plan.
2. "Add New", "Project", import the `coach` repository. Add `COACH_TOKEN` and `COACH_PASSWORD` in
   "Environment Variables", then "Deploy". The page does not work yet: the database is missing.
3. In the project, "Storage", create a **Neon** database, free plan, **Frankfurt** region, and link it to the
   project. Vercel adds `DATABASE_URL` by itself.
4. "Deployments", then "Redeploy".

Open `https://<project>.vercel.app`: the page asks for the password. The tables are created automatically.

The free database holds 1 GB, which means years of text and about 1,000 photos added from the page, which makes
them smaller. A photo from the discussion keeps its size, 4 MB at most. Offers checked on 24 December 2026:
https://vercel.com/docs/plans/hobby and https://neon.com/pricing.

## 3B. Your own machine
In `coach`, put the two settings in a `.env` file, which will not go into git:

    COACH_TOKEN=…
    COACH_PASSWORD=…

```bash
docker build -t coach .
```

```bash
docker run -d --name coach --restart unless-stopped -p 127.0.0.1:8080:8080 -v coach-data:/data --env-file .env -e COACH_CLIENT_IP_HEADER=X-Forwarded-For coach
```

The coach runs in the cloud: it needs a **public HTTPS** address. The simplest is Tailscale Funnel, free and
without a domain name:

```bash
tailscale funnel --bg 8080
```

The address shown, `https://<machine>.<network>.ts.net`, is the address of the page. A Cloudflare tunnel also
works, with a domain name: use `CF-Connecting-IP` instead of `X-Forwarded-For` in the command above. Do not open a port
on your home router.

That header carries the visitor's address, written by Tailscale. Without it all visitors look the same, and a stranger
who tries passwords would keep you from signing in for 15 minutes.

To update: `git pull`, run `docker build` again, `docker rm -f coach`, then the same `docker run` command. The
data is in the `coach-data` volume.

## 4. The page on the phone
Open the address, enter the password, then "Add to Home Screen". With a Garmin watch, connect it in
the settings ("Réglages"), opened from **Me** ("Moi"): see [garmin.md](garmin.md).

## 5. The coach session
The Claude account must have access to the repository: https://claude.ai/connect-github.

On https://claude.ai/code, create a "Coach" environment:
- **variable**: `COACH_URL=` followed by the address of the page, without `/` at the end;
- **network secret**: host = the address without `https://`, header `Authorization`, prefix `Bearer`, value =
  `COACH_TOKEN`. Saving the secret also allows this host on the network.

Open a session on **`coach` alone, in this environment**. To change the application, open the same repository in
another environment, without `COACH_URL`: nothing will go into the journal. With several repositories, or in a
Claude "project", the repository's settings are not all loaded and the memory would not work.

Check with a first message: "What day is it, and what do you know about me?". The coach must give the date and
say that it does not know you yet. If it says that the memory is not loaded, the problem comes from `COACH_URL`
or from the secret.

After that, talk normally, with the keyboard or the keyboard's microphone, and attach photos.

## 6. The Sunday review
Ask the coach, in its session:

> Create a scheduled task every Sunday at 8:40 pm, Paris time, that opens a new session with this
> message: "[scheduled task] Weekly review: process the pending messages and prepare the summary."

The `[scheduled task]` prefix is required: without it, this text would be kept as your own words.

## 7. Backup copies
The repository contains a GitHub workflow that makes an encrypted copy every night and keeps it for 30 days, with
the photos on Sundays. To turn it on, in the `coach` repository on GitHub: "Settings", "Secrets and variables",
"Actions":
- in the "Variables" tab, `COACH_URL`, the address of the page;
- in the "Secrets" tab, `COACH_TOKEN`, as above;
- in the "Secrets" tab, `BACKUP_PASSWORD`, 12 characters or more. **Keep it in the password manager too**: without it, the copies are
  unreadable, for everyone.

Until then the runs are marked "skipped", and the settings of the page say "Last backup: none". Start a first copy:
"Actions" tab, "Backup", "Run workflow". The date then appears in the settings, and the coach
warns you if the copies stop for more than 3 days. Free GitHub keeps 500 MB: with many photos, download a copy
from time to time instead, from the settings, "Download everything" ("Tout télécharger").

What is deleted disappears from the page right away, from Neon's history within 6 hours, and from the copies
within 30 days.

### Restore
Download the copy from the "Actions" tab, then decrypt it:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in coach.tar.gz.enc -out coach.tar.gz
```

Put it back into an **empty** database. With Neon, the address is in "Storage":

```bash
npm ci && DATABASE_URL="postgres://…" npm run restore -- coach.tar.gz
```

With Docker, server stopped and a new volume:

```bash
docker run --rm -v coach-data:/data -v "$PWD/coach.tar.gz:/tmp/coach.tar.gz:ro" coach node scripts/restore.ts /tmp/coach.tar.gz
```

This is also the way to move from A to B, or the other way round. The watch has to be connected again.

## 8. Keep it safe
Coach is only as safe as the accounts that hold it. Once is enough:
- **Two-factor sign-in** on GitHub, Vercel, Neon and Claude. Whoever enters one of them can read everything.
- **You alone on the repository**: "Settings", "Collaborators". What is pushed to `main` goes online with access to your
  data.
- **A password made by the password manager**, not one you use elsewhere.
- **Vercel**: in the project, "Settings", "Deployment Protection", keep "Vercel Authentication" on. It closes the other
  addresses of the project.
- **Claude**: in the privacy settings, choose whether your conversations may improve the models. See
  [ai-access.md](ai-access.md).
- **Backups on**, section 7: they are the only way back from something erased by mistake.

## If the phone is lost
Change `COACH_PASSWORD` and redeploy: all browsers are signed out. Changing `COACH_TOKEN` replaces the coach's
key: update it in the "network secret" and in the GitHub secrets, and paste the Garmin key again.
