# Coach v1 implementation plan

**Goal:** the memory platform, the Claude Code session that forgets nothing, and the tracking page.

**Plan of v1, finished, kept for the record. 1.1 replaced SQLite, restic and the hosting provider: see
[decisions.md](decisions.md).**

**Spec:** [spec-v1.md](spec-v1.md), [time.md](../time.md)

**Architecture:** a Node server that runs TypeScript directly, SQLite built into Node, a React page served by the
same server. The session calls the API through `bin/coach`, without dependencies.

**Stack:** Node ≥ 22.18, Hono, Zod, `node:sqlite`, `node --test`, React, Vite, restic, Docker.

## Global constraints
- No table name, field or rule is about sport. Interface in French, code in English (since 1.2: everything in English, page in the language of your choice).
- Without information: `silence` decides (`done` or `unknown`). "Assumed" is never stored.
- Output of a hook < 9,000 characters. No access without authentication, photos included.
- **No commit** (requested). Execution: directly in this session.

## Choices set by this plan
- **A single write command, `save`**: JSON on standard input, one transaction. It groups `note`, `plan`, `doc`,
  `view` and `handled` from the spec. During a session, one call is enough.
- **`document.load`** = `always` | `session` | `search`: what is loaded automatically is data, not a hard-coded
  list of types.
- **`measure.daily`** (reduction per day) and **`measure.domain`** (only the complete days of this domain go into
  the averages).
- The measures of a planned item are the volume counted if nothing is said. The targets (loads, exercises) go in
  `content` and are never counted.
- Platform unreachable: the message waits in a local file and is sent at the next hook.

## Review focus
1. Clock change and midnight: the local date stays right. → Task 1
2. Same message sent twice after a cut: a single row. → Task 2
3. Session described without a distance: the planned volume fills the gap, marked as assumed. → Task 3
4. Apostrophes, emojis and quotation marks in a message. → Tasks 2 and 5
5. Profile with several years: the context stays under the limit and keeps the essential. → Task 4

## Tasks
### 1. Time: `src/server/time.ts`, `test/time.test.ts`
- [x] `localDay(at: Date, tz): string`, `addDays`, `weekStart` (Monday), `diffDays`, `longDay`
- [x] Tests: 11:30 pm UTC = the next day in Paris; week of the clock change; 29 February

### 2. Storage: `src/server/{db,schemas,store}.ts`, `test/store.test.ts`
- [x] `openDb(path)`, `new Store(db, now)`, `addMessage`, `save`, `search`, `show`, `forget`
- [x] Tests: computed state (the 5 rows of the table in time.md); correction 3 weeks later;
      transaction cancelled if one part is invalid; unknown measure refused with suggestions;
      duplicate message; deletion that leaves the text nowhere, SQLite file included

### 3. Calculations: `src/server/stats.ts`, `test/stats.test.ts`
- [x] `stats(store, query)`: `value`, `confirmed`, `supposed`, range, days used and left out
- [x] Tests: planned outings without saying anything = their distance assumed; breakfast alone left out; trend

### 4. Context: `src/server/context.ts`, `test/context.test.ts`
- [x] `essential(store)`, `more(store, limit)`, `turn(store)`
- [x] Tests: 5 years of data < 9,000 characters with constraints and today's session; silence of
      more than 7 days; program almost empty; first start

### 5. API and access: `src/server/{auth,api,index,admin}.ts`, `test/api.test.ts`
- [x] Token, password, cookie, limited attempts, photos, export
- [x] Tests: every route refuses without access; blocked after failures; fake image type refused

### 6. Session, at that time in a second repository: `bin/coach`, `.claude/settings.json`, `COACH.md`
- [x] Tests of `bin/coach` against a real server; cut then resume; `Stop` blocks only once
- [x] Real Claude Code sessions with a fake profile

### 7. Page: `src/web/`
- [x] Today, History, Photos, Me, login; checked in Chromium, light and dark

### 8. Operations: `Dockerfile`, `src/server/backup.ts`, `docs/install.md`
- [x] restic backup, restore tested, Sunday task described

### 9. Independent review, fixes, update of the notes
