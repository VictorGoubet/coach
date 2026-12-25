# Backups

**By hand, for everyone**: on your page, settings, "Download everything" ("Tout télécharger"). It holds your data and your photos.

## Every night, on GitHub
In a **private** repository of your own, never a public one nor a fork of this one: anyone can download what a public repository keeps, and the copy refuses to run there. Create an empty private
repository, put [`scripts/backup.yml`](../scripts/backup.yml) in it as `.github/workflows/backup.yml`, and nothing else. It makes an encrypted copy every night and keeps it for 30 days, with the photos on Sundays.
To turn it on, in that repository: "Settings", "Secrets and variables", "Actions":
- in the "Variables" tab, `COACH_URL`, the address of the page;
- in the "Secrets" tab, `COACH_TOKEN`, [the key of the coach](security.md);
- in the "Secrets" tab, `BACKUP_PASSWORD`, 12 characters or more. **Keep it in the password manager too**: without it, the copies are
  unreadable, for everyone.

Until then the runs are marked "skipped", and the settings of the page say "Last backup: none". Start a first copy:
"Actions" tab, "Backup", "Run workflow". The date then appears in the settings, and the coach
warns you if the copies stop for more than 3 days. Free GitHub keeps 500 MB: with many photos, download a copy
from time to time instead, from the settings, "Download everything" ("Tout télécharger").

What is deleted disappears from the page right away, from Neon's history within 6 hours, and from the copies
within 30 days.

## Restore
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

This is also the way to move from Vercel to your own machine, or the other way round. The watch has to be connected again.
