# Specification v1

Status: **approved by Victor on 2026-12-24.** Updated the same day for 1.1: Garmin watch, free hosting,
Postgres database, dictation instead of calls. The other notes give the context.

## 1. Purpose
A sport and nutrition coach in the phone, who knows the person over years. Claude Code is the coach. The
platform is its memory and the tracking page. It does not call any LLM.

Success if: we talk, the coach knows where we are, it adapts without judging, and nothing is lost.
Failure if: we have to fill in forms, it forgets, it makes us feel guilty, or a new sport requires a change in
the code.

## 2. Scope
**In v1**: setup through conversation, program and its rework under constraints, session in progress, nutrition
that can be turned on, weekly review, photos, long-term memory, tracking page, Garmin watch, backup and export.

**Not in v1**: other watches and Strava, overlaying photos, ticking a set on the page, reading without a
network, several people on one installation (each has their own), API key and other models. Each piece of data is
still attached to a person.

## 3. Approaches
| Approach | Chosen? | Reason |
|---|---|---|
| Our app with an API key | No | Discussion, voice and photos to build, AI paid per use |
| Claude app (chat) and connector | No | Nothing guarantees that Claude reads and notes every time |
| **Claude Code, hooks and platform** | **Yes, Victor's choice** | Voice and photos already there, and the hooks guarantee the memory |

## 4. The parts
A single repository, Victor's choice. A development session must not note anything in the journal: it is opened
in an environment without `COACH_URL`, where the hooks and tools stay silent.

**The platform.** A server (Node, TypeScript, Hono) and the tracking page (React, Vite, can be installed on the
home screen). Everything is in a Postgres database, photos included. Without `DATABASE_URL`, the database is
built into the server and fits in a folder: the same code runs on Vercel and on a computer at home.

**The session**, opened to talk to the coach.
- `COACH.md`: the coach's way of being.
- `.claude/settings.json`: the hooks.
- `bin/coach`: a single file, used by the hooks **and** by Claude.

Claude goes through tools: `bin/coach mcp` is a small MCP server started in the session. The command alone was
not enough: in real conditions, Claude Code refuses long JSON in a command line, and nothing was noted. It stays
as a fallback, with a JSON file.

## 5. Data
Everything carries `person_id`. No table or field name is about sport.

| Table | Content |
|---|---|
| `person` | Name, time zone (Europe/Paris to start with, confirmed at setup), language (`fr` by default), and whether the watch is worn all day or only for sport |
| `message` | Exact words, date, session, origin (`person`, `scheduled` or `watch`), state (`pending`, `handled`, `nothing`) |
| `entry` | Journal: free type, title, start and end, text, `data` JSON, estimated or not, original messages, linked planned item, replaced entry, filled by a source or not |
| `measure` | Register: name, optional subject ("load" / "squat"), unit, description, synonyms, and what the subject belongs to (the muscle of an exercise) |
| `measure_value` | Entry **or planned item**, measure, value, optional range, group number (the set), date, and whether a source recognised it by itself |
| `day_coverage` | For a day and a free domain ("nutrition"): complete or partial. Nothing means unknown |
| `planned` | Title, free type, start and end of the period, content and exercises of its own (otherwise those of the session of the same name in the program), stated state (`confirmed`, `not_done`, `cancelled` or nothing), meaning of silence (`done`, `optional` or `unknown`) |
| `document` | Free type (portrait, constraints, goal, strategy, knowledge, summary…), text, active or not, period, review date; all versions are kept |
| `photo` | Image, date, caption, linked entry |
| `view` | Component of the page, position, validated JSON description |
| `target` | Where a measure should get or the range it should stay in, for a day, a week, a month or by a date, and where it was at the start |
| `layout` | How a type of activity is shown: validated JSON description, one per type |
| `program` | What is agreed for now, as validated JSON: only the title is required. One row per change, with its reason |
| `exercise` | What was said of an exercise whatever the session: other names, muscles, gear, usual load, picture, free fields. Its last time, best and progress are computed from the journal |
| `event` | What life brings: free title and type, first and last day (none while nobody knows), effect on the sessions, feeling, note, and when to ask how it went |
| `trait` | Any fact about the person that is not a figure to follow: free name, value and topic, and who wrote it |
| `source` | For each connected source: encrypted key and state of the reading. Never in the export |
| `source_seen` | What has already arrived from a source, or what the person erased and must not come back |

Correcting creates a new entry that replaces the old one. Deleting is done only when the person asks, and really
erases: original messages, entries, old versions and photos. The summaries concerned have to be rewritten. At the
hosting provider, the database history expires in a few hours; the encrypted copies, in 30 days. The history of
the discussions in Claude is deleted in Claude: the coach reminds the person of this.

## 6. Time and silence
Full rules in [time.md](../time.md).
- The state of a planned item is computed when reading: if nothing is said and the period is over, `silence`
  decides. A session is `done`, nutrition is `unknown`. An `optional` session is unknown too, and counts once confirmed.
- A session that falls inside an event with the effect `pause` is `paused`: neither done nor missed, even when the event is told afterwards.
- Answers always distinguish "assumed" and "confirmed".
- An assumed session counts with its **planned** volume (10 km, 1 h). Totals give both parts.
- After more than 7 days without any message, the rule does not change, but the coach asks a single question
  when the person comes back and corrects everything at once if needed.
- Nutrition: only **complete** days go into the averages. The coach judges whether a day is complete; a breakfast
  alone is not.
- The coach plans a few weeks ahead. The context says when fewer than 7 days are left.

## 7. The session
| Hook | Action |
|---|---|
| `SessionStart` (startup, resume, clear, compact) | In the cloud, brings the copy of the repository up to date. Shows `coach context`: date and time, active documents, today, tomorrow, week, last 7 days, last summaries, pending messages |
| `UserPromptSubmit` | Saves the message, then shows date, time and today's session |
| `Stop` | If a message is still pending in this session, blocks **once** and asks to process it. With `stop_hook_active`, lets it finish |
| `PreCompact` | Instruction: keep the state of the session in progress and the decisions not noted |

- A message less than 10 minutes old stays with its discussion: two open discussions do not note it twice.
- A message still pending appears at the next `coach context` and is picked up by the scheduled task.
- Platform unreachable: the hook does not block the conversation. It tells Claude that nothing is saved, and
  Claude tells the person.
- A message sent again because the answer was lost counts only once. A message already noted cannot give a second
  entry.
- A session stated as not done stays so until the person says otherwise, and its volume cannot be counted.
- Claude Code cuts the output of a hook at 10,000 characters. So `coach context` stays under 9,000: time,
  constraints, goal, current strategy, today, tomorrow, pending messages. It ends with the list of what is left
  to read (`coach context --more`). A test checks the limit with a profile of several years.

Tools: `context`, `save`, `search`, `show`, `list`, `stats`, `garmin`, `add_photo`, `see_photo`, `forget`.
`save` records everything at once (journal, planned, documents, views, processed messages): all of it goes
through or nothing does. Inputs and outputs in validated JSON, errors that Claude can read.
`stats` does the calculations: sum, average, minimum, maximum, trend, per day, week or month, with the number of
days filled in.

### The watch
Details in [garmin.md](../garmin.md), and in [architecture.md](../architecture.md) for other sources. Past activities and
daily numbers go straight into the memory. Recent activities also arrive as messages to file, so the `Stop` check
applies to them too.

## 8. The coach (`COACH.md`)
The instructions given to Claude are in English, and the coach speaks the person's language.
- Setup: listen first, ask again only for what is missing, have the person read the portrait.
- Speak the language of the person's sport, and follow what matters in that one.
- Respect the written constraints. For Victor: 3 × 10 km and 2 × 1 h of strength training, fixed volume; content
  can be changed for the 2 strength sessions and 1 run.
- Suggest, explain, accept a refusal. Never blame.
- During a session: short answers, one suggestion at a time.
- Nutrition: ranges, never false precision. Active only if the person wants it.
- Photos: describe visible trends, not a body fat rate to the nearest percent.
- Every strategy keeps its why, its review date and its result.
- Advice starts from `knowledge/`: a playbook of decisions and the findings behind it, with their certainty, limits and papers. What works for the
  person, seen in their own figures, wins over it. The platform works out the figures to compare (`src/server/signals.ts`).
- Health: in case of pain, feeling faint, fast weight loss or a difficult relationship with food, slow down and
  refer to a professional.

## 9. The tracking page
In the language the person chooses in the settings, French by default. Designed for the phone, light and dark.

    ┌──────────────────────────────────┐
    │ Thursday 24 December             │
    │ TODAY                            │
    │ Strength B, 1 h                  │
    │ Squat · Leg press · Lat pulldown │
    │ TOMORROW   Run 10 km             │
    │ M T W T F S S                    │
    │ ● ◌ ● ○ ○ · ·                    │
    │ ● confirmed ◌ assumed ○ planned  │
    │ Weight, 12 weeks        ╲__╱╲_   │
    ├──────────────────────────────────┤
    │   Today · Program · Stats · Me   │
    └──────────────────────────────────┘

Each screen answers one question, and each thing has one place.

- **Today**, what now: what is going on in their life, whether they are getting closer to their goal, any day of the week with what was planned, done and measured, one tap to say that a session was done or not, tomorrow, then the coach's views without
  figures.
- **A session**, opened from Today or Program: its steps in order with pictures, sets, load, rest and gear, those done one after the other
  held together, alternatives with their own load, and for each one the last time, the best and the notes. It follows what the coach changes while it is being done.
- **Program**, where they are going, in four parts:
  - The week: its sessions whatever the day, each one to open or tick, with a choice by type when there are many.
  - The goals, in one card: in words, then as figures.
  - What is coming in their life, if anything is.
  - The details, folded: what the person and the coach agreed on, with its phases and free blocks, and what changed with the reason. Nothing
    still being discussed shows.
- **Stats**, what happened, with one filter by type of activity:
  - Progress, over 4 weeks, 3 months, 1 year or everything: the coach's views with figures, then what activities have in
    common. A measure that only one activity gives is under that activity, and the body and sleep are under Health.
  - Journal: every activity and note, with search and period.
- **Me**, who they are: a silhouette in 3D that turns under the finger, today or at the goal, a rank out of ten for their age
  and sex, and a few lines from the coach, written again every week. The ranks open as a pyramid with what would bring the next one closer, and the last ones are out
  of reach on purpose. An image for a story can be shared, made on the device, without weight or fat written on it. The silhouette and the rank can be turned off, and do not exist under 18.
- **What the coach knows**, opened from Me: the facts it learnt and its notes, with correction and deletion.
- **Photos**, opened from Me next to the silhouette: add from the phone, gallery by date. Also a fallback if the photos of
  the discussion cannot be retrieved.
- **Settings**, opened from Me: sources, birth date, sex and height, language, export.

### Towards the goal
`src/server/direction.ts` answers one question, in the same words for the page and for the coach. It keeps two things apart, because one proves nothing without the other:
- **The work**, over 4 weeks: sessions done out of those planned, or active days next to their usual when few are planned. About a third holds, three quarters builds.
- **The results**, over 8 weeks: each target without a rhythm, the strength on the exercises of the program, VO2 max. A change counts when it stands out from the scatter of the points around their line.

Good work without results gives "stalled", which questions the plan. Work without any figure gives "unmeasured". Two weeks or more of pause in four give no verdict.

View components: curve, bars, key figure, calendar, list, text.

## 10. Security
- HTTPS everywhere. Nothing can be read without logging in, photos included.
- The Garmin key is pasted on the page, never in the discussion, and the coach has no access to it. Only the page connects or disconnects a source.
- Page: long password, `HttpOnly` cookie, attempts limited even when they are sent all at once.
- Photos lose the place, the date and the device they carry before they are stored.
- Erasing asks the person first, in the session.
- `bin/coach`: separate token that can be revoked, kept in the "network secrets" of the Claude environment, never
  in a repository.
- Encrypted daily backup outside the server. Full export: JSON and photos.
- Personal Claude account and repository.

## 11. Build order
1. Platform: data, time rules, API and `coach` command.
2. Session: hooks and `COACH.md`. Tested here with real sessions and a fake profile.
3. Tracking page.
4. Hosting, backups, scheduled task for the weekly review. Trial on the phone.

Steps 1 to 3 need no account. Step 4 requires hosting, a personal Claude account and a private GitHub repository.

**Where the session runs**: cloud session. Remote Control stays possible with the same command.

**Weekly review**: the scheduled task on Sunday evening processes the pending messages and prepares the summary.
The coach talks about it at the next discussion. No notification in v1.

## 12. Checked since
| Question | Answer |
|---|---|
| Is a photo sent in a cloud session a file? | Yes, the coach stores it unchanged |
| Voice? | Dictation with the microphone: the text arrives like a normal message, so it is noted |

## 13. Left to the builder
Secondary libraries, exact shape of the JSON, visual style (to be shown before it is fixed), format of the
summaries, hosting provider.
