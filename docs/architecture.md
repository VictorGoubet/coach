# Architecture

One rule runs through the code: **it knows shapes, never sport**. Sessions, measures, documents and views are created
by the coach or by a source, with free names.

## Develop
A folder linked to a coach **is** the coach: its messages go into the memory. To work on the code, use another clone, not linked, or set `COACH_URL=` to nothing.

| Command | |
|---|---|
| `npm ci && npm run build` | Dependencies, and the page in `dist/` |
| `npm run dev:web` | The page with live reload |
| `npm run typecheck` | Types, and the words missing in a language |
| `npm test` | Every test, on a database in memory |

## What is where
| | |
|---|---|
| `src/server/data/` | The base: the tables, the types, what a request may hold, and the store, which reads. The tables are applied at each start, so they must accept an older database |
| `src/server/memory/` | What is kept: `save.ts` runs one request as one transaction, with one file per subject (entries, planned, events, documents, dishes), and what erases |
| `src/server/training/` | The program, the sessions, the exercises and their cards |
| `src/server/progress/` | What the figures say: totals, trends, the way to the goal, the check-up |
| `src/server/coach/` | What the coach receives: the context, the first conversation, and the same tools for apps, at `/mcp` |
| `src/server/page/` | What the page receives: the views, and how an activity is shown |
| `src/server/sources/` | Where data comes from by itself |
| `src/server/reminders/` | What to ask on the phone, and when. The host wakes `/api/remind` up every three hours, which also reads the watch. Anyone may call it: it limits itself and only ever sends what is due |
| `src/server/http/` | The routes, and who may use them |
| `src/server/index.ts`, `vercel.ts` | The two ways to start: any machine, or Vercel |
| `src/web/` | The page: one file per screen in `screens/`, what they are made of in `parts/` and `ui/`, the rest in `lib/` |
| `src/languages/` | The words of the page, one file per language |
| `COACH.md`, `knowledge/` | The coach's way of being, and what its advice rests on |
| `AGENTS.md` | What an agent opening this folder should do. `CLAUDE.md` loads both files for Claude Code |
| `bin/` | The link between a session and the server, the coach's tools and the installation, without dependencies |
| `scripts/` | The build for Vercel, and putting a copy back |
| `.claude/`, `.mcp.json`, `.cursor/`, `.codex/` | The hooks and tools that load the memory and check that everything is noted |
| `test/` | The tests, by subject |

## Sources
`sources/index.ts` does what all sources share: the encrypted key, one reading at a time, at most every ten minutes, the
past filled in little by little, errors and pauses. A **connector** only knows how to talk to one service, and gives
two shapes:

- **Days**: figures such as sleep or steps. They become measures.
- **Activities**: a kind in the words of the service, a name, a time and figures. They go into the journal.

An activity counts at once, unless that day already has something told, planned or given by another source: then it
waits for the coach, so that nothing counts twice. What the coach writes about it takes its place. What the person
erases does not come back.

What a source recognised by itself is marked `guessed` until the person confirms it. For who does not trust it
(`person.watch_exercises`), every reading leaves it out: `BELIEVED` in `data/store.ts` is that condition.

### Add a source
1. Write a `Connector` (`sources/source.ts`) in its own file. `garmin.ts` is the example.
2. Add it to `CONNECTORS` in `sources/index.ts`.
3. Add how to get a key to `sources.steps` in each language file.

The settings, the history, the trends and the alerts follow by themselves. A figure of a new sort needs a name in
`watch.measures`.

## How an activity is shown
The page knows a few blocks: large figures, list, table, bars, text. The coach chooses and orders them **once per type of
activity** and the `layout` table keeps the choice, so showing an activity never calls a model. The context lists the types
still to learn, with their measures. Until then, and for anything new, the plain layout groups the figures by subject and
set. A new sort of block goes in `layoutSpec` (`data/schemas.ts`), `page/layout.ts` and `web/parts/Activity.tsx`.

## The check-up on Me
`progress/norms.ts` holds the published norms with their sources, `progress/profile.ts` what is worked out from them. Every
axis uses one scale, `RARITY`: 30 points in the middle of the population, 70 for one person in a hundred, then a straight line to the best in the world. It says what the body is and can do today, never the habits. Each axis is the weighted mean of its parts, listed with their weights in `AXES`: a part of its own needs a norm, a weight there, and its words in both languages. A weight of 0 shows the figure without scoring it, when no norm is sound. `progress/stamina.ts` compares the two best efforts it finds in the journal, leaves out what looks easy (rated so, a low heart rate, far too slow, hilly), and asks the person about the rest. `progress/strength.ts` brings any big lift back to a bench press by the picture of the exercise.
The rank is half the mean of the axes that are known, at least two, and half that of the weakest two: it never calls a model. `LADDER` sets the points
and the number of known axes each rank asks for, each rank has three tiers, their names are in the language files and their emblems and colours in `web/ui/Emblem.tsx`. The coach gives what a formula cannot: the text (a
document of kind `assessment`), the targets, a share of fat seen in photos, and the proportions of the silhouette.
`web/parts/Silhouette.tsx` draws the body in a WebGL shader, without a library: a lean core sized by lean mass, and around it a
layer whose volume is the kilos of fat. The girths of a tape (`progress/girths.ts`) size each part: `partsOf` holds, for each one, the straight line that ties the girth of the drawing to its core and its fat. Change a shape of the shader, and that line must be fitted again. Nothing about the body is sent for someone under 18 or who turned it off.

## Add a language
Copy `src/languages/en.ts`, translate it, and add it to `src/languages/index.ts`. `npm run typecheck` says what is
missing.

## Tests on a real Postgres
`COACH_TEST_POSTGRES=postgres://…` runs the same tests on **an empty database, which is erased**, one test file at a time.
