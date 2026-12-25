# Decisions

## Decided by the owner
- All the coaching logic goes through an LLM, with an interchangeable model (Claude to start with).
- Generic schemas, no sport hard-coded.
- The platform is the long-term memory and the tracking page; the coach is Claude.
- The coach runs in Claude Code. It reads and notes by itself, the session guarantees that nothing is forgotten.
- It knows the date, and what is planned today and tomorrow.
- Without information: session done, nutrition unknown. See [time.md](../time.md).
- Nutrition module that can be turned on.
- Daily use from the phone.
- Design first, implementation next. Personal GitHub repository.
- Spec v1 approved on 2026-12-24.
- 100% free hosting, easy to deploy by anyone. The server at home as a fallback.
- Connection to Garmin Connect.
- Really any sport activity, not only running.
- A page that is "both sexy and well designed, Apple style", easy to understand, not cluttered.
- A single repository for the application and the coach. See section 4 of [spec-v1.md](spec-v1.md).
- Commits are in his name only, without a co-author.
- Voice means dictation with the microphone, not voice conversation.
- Everything in the repository is in English: code, comments, file names, documentation. The app and the coach
  speak the language chosen by the person, French by default, English available.

## Proposed in spec v1, so approved with it
- Web app that can be installed on the home screen (PWA), rather than a native app.
- Four data building blocks: see [data-model.md](data-model.md).
- The calculations are done by the code, the interpretation by the LLM.
- Flexible calendar: the program is an intention, not a list of debts.
- Photos behind the sign-in, deletable, never in git, encrypted in the backup copies.
- Health caution: the coach slows down and refers to a professional in case of pain, weight loss that is too
  fast, or a difficult relationship with food.
- Start with a single user, but attach each piece of data to a person from the beginning.

## Chosen for 1.1
- **Vercel and Neon**: free, no bank card. Netlify would work too, without adding anything more.
- **Postgres everywhere**, built into the server when there is none: a single version of the code to maintain.
- **Garmin's official access** to your own data, read-only. No Garmin password stored, no workaround login.
  See [garmin.md](../garmin.md).
- **One installation per person**: their data, their accounts, their password.

## Chosen for 1.3
- **The name is Coach.**
- **Sources are modules**: a common engine, and one connector per service.
- **The whole past comes in**: activities go into the journal by themselves, and count once.

## Open
1. Should the coach write first, on its own initiative? Not for now.
2. Strava, Apple Health, other watches? Each would be one more connector: see [architecture.md](../architecture.md).

## Known limits
- The photos and the journal are not encrypted by the application in the database: whoever holds the Neon account, or
  the disk at home, can read them. Only the keys of the sources are.
- A question is asked before the coach erases anything, by a rule of Claude Code. It covers the tool and `bin/coach`, not
  every command one could write.
- In a Claude "project" or a session with several repositories, nothing is noted: the repository's settings are
  not loaded there. Open `coach` alone.
- The Garmin connection works with a real account, and the coach has filed real activities.
- When the watch is not worn at night, there is no sleep or heart rate variability, and the resting heart rate Garmin
  gives can be far too high. The page and the coach's context say so. Charts and averages still include it.
- The application is online on Vercel and Neon since 2026-12-25: the server answers, reaches its database, and
  signing in on the page works, and so does a cloud session with the network secret.
- Safari on iPhone has not been tried.
