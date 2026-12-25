import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import { LANGUAGES, LANGUAGE_CODES, type Language, type WatchKey } from "../languages/index.ts";
import type { Db, Value } from "./db.ts";
import { type Compared, compare, correctExercises, describeExercise, noteExercises, toConfirm } from "./exercises.ts";
import { cleanImage } from "./image.ts";
import { type Figure, card, draw } from "./layout.ts";
import {
  type Choice,
  type BodyShape,
  type Exercise,
  type ForgetInput,
  type LayoutItem,
  type LayoutSpec,
  type MeasureValueInput,
  type MessageInput,
  type Reduction,
  type SaveInput,
  type SearchInput,
  type ViewSpec,
  UserError,
  forgetSchema,
  measureSchema,
  messageSchema,
  parse,
  plannedItem,
  saveSchema,
  searchSchema,
} from "./schemas.ts";
import { emptyViews } from "./page.ts";
import { currentValue } from "./profile.ts";
import { adjust, agreedSessions, asLately, done, program, saveProgram, sessionNamed, unplanned } from "./program.ts";
import { saveCard } from "./cards.ts";
import { eaten, forgetInDishes, saveDish } from "./dishes.ts";
import { extracts } from "./extract.ts";
import { diffDays, addDays, localDay } from "./time.ts";

export type Author = "coach" | "person";
export type PlannedState = "planned" | "confirmed" | "supposed" | "unknown" | "not_done" | "cancelled" | "paused";

export interface Person {
  name: string;
  timezone: string;
  /** The one the page is in and the coach speaks. */
  language: Language;
  born: string | null;
  sex: "female" | "male" | null;
  height: number | null;
  shape: BodyShape | null;
  body: boolean;
  watch: "always" | "sport";
  /** Without it, what a watch recognised of the exercises is kept, and shown nowhere. */
  watch_exercises: boolean;
  /** What they want, the most important first, with what tells whether it comes. */
  goals: { title: string; measures: { id: number; better: "up" | "down" | null }[]; /** The loads of the program tell it too. */ strength: boolean }[];
}
export interface Target {
  measure: MeasureRow;
  value: number;
  /** With it, the target is a range to stay in. */
  max: number | null;
  per: "day" | "week" | "month" | null;
  by: string | null;
  start_value: number | null;
  start_day: string;
}
export interface Trait {
  id: number;
  topic: string;
  name: string;
  value: string;
  author: Author;
  at: string;
}
export interface LifeEvent {
  id: number;
  title: string;
  type: string;
  start: string;
  /** Null while it goes on without a known end. */
  end: string | null;
  effect: "pause" | "lighter" | "adapt" | "none";
  feeling: "good" | "low" | null;
  note: string;
  ask_on: string | null;
  /** What to ask that day, on their phone. */
  ask: string;
  pain: Pain | null;
}
export interface Pain {
  place: string;
  side: "left" | "right" | "both" | null;
  /** Out of ten, one a day, the oldest first. */
  levels: { day: string; level: number }[];
}
export interface MeasureRow {
  id: number;
  name: string;
  subject: string | null;
  unit: string;
  description: string;
  aliases: string[];
  daily: Reduction;
  domain: string | null;
  part: string | null;
}
export interface NamedValue {
  measure_id: number;
  name: string;
  subject: string | null;
  unit: string;
  daily: Reduction;
  value: number;
  low: number | null;
  high: number | null;
  group: number | null;
  /** A source recognised it by itself, and nobody checked. */
  guessed: boolean;
}
export interface Planned {
  id: number;
  title: string;
  type: string;
  start: string;
  end: string;
  time: string | null;
  content: string;
  exercises: Exercise[];
  silence: "done" | "optional" | "unknown";
  state: PlannedState;
  /** An entry tells how it went, so ticking it would say nothing more. */
  told: boolean;
  /** From the session of the same name in the program. */
  aim: string | null;
  duration: string | null;
  /** Why it is not as in the program, or what puts it on hold. */
  why: string;
  /** Its content is not the one of the program. */
  adapted: boolean;
  measures: NamedValue[];
  /** What it depends on. */
  choices: Choice[];
  /** Which one it was, from 1. */
  chosen: number | null;
}
export interface Entry {
  id: number;
  type: string;
  title: string;
  day: string;
  end_day: string | null;
  time: string | null;
  text: string;
  data: Record<string, unknown>;
  estimated: boolean;
  planned_id: number | null;
  replaced_by: number | null;
  /** Filled by a source, not told: the figures of a day, an activity, or an activity still to match with what was told or planned. */
  auto: "day" | "activity" | "waiting" | null;
  measures: NamedValue[];
}
export interface Doc {
  id: number;
  kind: string;
  title: string;
  load: "always" | "session" | "search";
  active: boolean;
  from: string | null;
  to: string | null;
  review_on: string | null;
  to_rewrite: boolean;
  body: string;
  author: Author;
  version: number;
  updated_at: string;
}
export interface Message {
  id: number;
  at: string;
  session: string;
  source: "person" | "scheduled" | "watch";
  text: string;
  state: "pending" | "handled" | "nothing";
}
export interface Photo {
  id: number;
  mime: string;
  day: string;
  caption: string;
  entry_id: number | null;
}
export interface SearchHit {
  kind: string;
  id: number;
  day: string;
  type: string;
  text: string;
}

export interface WatchValue {
  key: WatchKey;
  subject?: string | undefined;
  /** The broader word of the source for this subject, when it has one. */
  of?: string;
  /** What the subject belongs to, in the words of the source. Empty when it has none. */
  part?: string;
  unit: string;
  daily: Reduction;
  description?: string;
  value: number | undefined;
}
export interface WatchSource {
  day: string;
  values: WatchValue[];
  text?: string;
}
/** What a watch says of one day, by origin: one that fails leaves what the others gave. */
export interface WatchDay {
  day: string;
  sources: Record<string, { values: WatchValue[]; text: string }>;
}
/** One activity as a source gives it. `kind` is the source's own word for the sport. */
export interface Activity {
  id: string;
  kind: string;
  name: string;
  day: string;
  time?: string | undefined;
  values: WatchValue[];
  /** Everything the source measured, in words, for the coach. */
  text: string;
  /** The exercises it recognised, in words, apart for those who do not trust them. */
  recognised?: string;
}

/** Without one of these, the watch was not worn at night: its resting heart rate comes from the day and is often far too high. */
const NIGHT: (WatchKey | null)[] = ["sleep", "sleep_score", "hrv"];

/** Means nothing when the watch is only worn for sport. The rest comes from the activities, or from a scale. */
const ALL_DAY: (WatchKey | null)[] = [...NIGHT, "resting_heart_rate", "body_battery", "steps", "pushes", "energy", "stress"];

/** A day a watch filled, next to what is usual for this person. */
export interface WatchToday {
  day: string;
  text: string;
  values: { key: WatchKey | null; name: string; subject: string | null; unit: string; value: number; usual: number | null; unreliable: boolean }[];
}

/** With the figures its type of activity shows first. */
export type Carded = Entry & { card: Figure[] };
export interface Journal {
  entries: Carded[];
  types: { type: string; count: number }[];
}

export interface Forgotten {
  documents_to_rewrite: { id: number; kind: string; title: string }[];
  from_the_same_words: { kind: string; id: number; title: string }[];
  /** Their entry is gone: silence would count them as done again. */
  planned_to_settle: number[];
  reminder: string;
}

/** An identical save within this time is the same one, sent again. */
const REPEAT_MS = 10 * 60_000;

type SearchKind = LinkKind | "message";
type LinkKind = "entry" | "planned" | "document" | "event";

/** A condition on values `v`: what a watch recognised of the exercises only counts for those who trust it. */
export const BELIEVED = "(NOT coalesce(v.guessed, false) OR (SELECT watch_exercises FROM person LIMIT 1))";

/** The figures attached to a row, in one query whatever the number of rows. */
const valuesOf = (owner: "entry_id" | "planned_id", row: string) => `
  (SELECT coalesce(json_agg(json_build_object(
     'measure_id', v.measure_id, 'name', m.name, 'subject', m.subject, 'unit', m.unit, 'daily', m.daily,
     'value', v.value, 'low', v.low, 'high', v.high, 'group', v.series, 'guessed', coalesce(v.guessed, false)) ORDER BY v.id), '[]'::json)
   FROM measure_value v JOIN measure m ON m.id = v.measure_id WHERE v.${owner} = ${row}.id AND ${BELIEVED}) AS measures`;
const ENTRY_QUERY = `
  SELECT e.id, e.type, e.title, e.day, e.end_day, e.time, e.text, e.data, e.estimated, e.planned_id, e.replaced_by, e.auto,
         ${valuesOf("entry_id", "e")}
  FROM entry e`;
const PLANNED_QUERY = `
  SELECT p.id, p.title, p.type, p.start_day AS "start", p.end_day AS "end", p.time, p.aim, p.duration, p.content, p.exercises, p.silence, p.said, p.why, p.choices, p.chosen,
         (SELECT min(e.day) FROM entry e WHERE e.planned_id = p.id AND e.replaced_by IS NULL) AS told_on,
         ${valuesOf("planned_id", "p")}
  FROM planned p`;
const DOCUMENT_QUERY = `
  SELECT d.id, d.kind, d.title, d.load, d.active, d.from_day AS "from", d.to_day AS "to", d.review_on,
         d.to_rewrite, v.body, v.author, v.id AS version, v.at AS updated_at
  FROM document d JOIN document_version v
    ON v.id = (SELECT max(id) FROM document_version WHERE document_id = d.id)`;
const PHOTO_QUERY = "SELECT id, mime, day, caption, entry_id FROM photo";

type PlannedRow = Omit<Planned, "state" | "told"> & { said: PlannedState | null; told_on: string | null };

export const normal = (value: string) =>
  value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
/** What the full-text index sees: plain words, no accents. Its size limit is far above any real text. */
export const indexable = (value: string) => normal(value.slice(0, 200_000)).replace(/[^\p{L}\p{N}]+/gu, " ");

const label = (m: { name: string; subject?: string | null | undefined }) =>
  m.subject ? `${m.name} / ${m.subject}` : m.name;

export class Store {
  readonly db: Db;
  readonly personId = 1;
  private readonly clock: () => Date;
  /** Read on almost every call, so kept until something here changes them. */
  private known: { person?: Person; measures?: MeasureRow[]; events?: LifeEvent[] } = {};

  constructor(db: Db, clock: () => Date = () => new Date()) {
    this.db = db;
    this.clock = clock;
  }

  // --- small helpers -------------------------------------------------------

  private async insert(sql: string, ...args: Value[]): Promise<number> {
    return (await this.db.get<{ id: number }>(`${sql} RETURNING id`, ...args))!.id;
  }
  /** One writer at a time: two conversations cannot both record the same message. */
  private async write<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(async () => {
        await this.db.all("SELECT pg_advisory_xact_lock(4213, ?)", this.personId);
        return work();
      });
    } finally {
      this.known = {};
    }
  }
  private async mustExist(table: string, id: number, what: string): Promise<void> {
    if (!(await this.db.get(`SELECT 1 FROM ${table} WHERE id = ? AND person_id = ?`, id, this.personId)))
      throw new UserError(`${what} ${id} does not exist.`, 404);
  }

  now(): Date {
    return this.clock();
  }
  async person(): Promise<Person> {
    return (this.known.person ??= (await this.db.get<Person>("SELECT name, timezone, language, born, sex, height, shape, body, watch, watch_exercises, goals FROM person WHERE id = ?", this.personId))!);
  }
  async today(): Promise<string> {
    return localDay(this.now(), (await this.person()).timezone);
  }

  // --- messages ------------------------------------------------------------

  /** Keeps the person's exact words. Sending the same `uid` twice stores them once. */
  async addMessage(input: MessageInput): Promise<{ id: number; state: Message["state"] }> {
    const m = parse(messageSchema, input);
    return this.write(async () => {
      const known = await this.db.get<{ id: number; state: Message["state"] }>("SELECT id, state FROM message WHERE uid = ?", m.uid);
      if (known) return known;
      const at = m.at ?? this.now().toISOString();
      const state = m.source === "scheduled" ? "nothing" : "pending";
      const id = await this.insert(
        "INSERT INTO message (person_id, uid, at, session, source, text, state) VALUES (?, ?, ?, ?, ?, ?, ?)",
        this.personId, m.uid, at, m.session, m.source, m.text, state,
      );
      if (m.source === "person")
        await this.index("message", id, localDay(new Date(at), (await this.person()).timezone), "message", m.text);
      return { id, state };
    });
  }

  /** What a watch recorded belongs to every conversation. */
  async pending(session?: string): Promise<Message[]> {
    return this.db.all<Message>(
      `SELECT id, at, session, source, text, state FROM message
       WHERE person_id = ? AND state = 'pending' ${session === undefined ? "" : "AND (session = ? OR source = 'watch')"} ORDER BY at, id`,
      this.personId, ...(session === undefined ? [] : [session]),
    );
  }

  /** What an ended session left behind. Recent messages belong to a conversation that may still be handling them. */
  async leftover(): Promise<Message[]> {
    const limit = new Date(this.now().getTime() - 10 * 60_000).toISOString();
    return (await this.pending()).filter((m) => m.at < limit || m.source === "watch");
  }

  /** The local day the person last spoke, before the given instant if any. */
  async lastMessageDay(before = "9999"): Promise<string | undefined> {
    const row = await this.db.get<{ at: string | null }>(
      "SELECT max(at) AS at FROM message WHERE person_id = ? AND source = 'person' AND at < ?", this.personId, before,
    );
    return row?.at ? localDay(new Date(row.at), (await this.person()).timezone) : undefined;
  }

  // --- measures ------------------------------------------------------------

  async measures(): Promise<MeasureRow[]> {
    return (this.known.measures ??= await this.db.all<MeasureRow>(
      `SELECT id, name, subject, unit, description, aliases, daily, domain, part FROM measure
       WHERE person_id = ? ORDER BY name, subject NULLS FIRST, id`,
      this.personId,
    ));
  }

  private async matchMeasure(name: string, subject: string | undefined | null): Promise<MeasureRow | undefined> {
    const [n, s] = [normal(name), normal(subject ?? "")];
    const rows = await this.measures();
    return (
      rows.find((m) => normal(m.name) === n && normal(m.subject ?? "") === s) ??
      rows.find((m) => {
        const aliases = m.aliases.map(normal);
        return m.subject === null ? !s && aliases.includes(n) : normal(m.name) === n && aliases.includes(s);
      })
    );
  }

  /** Those with something to show: a name only a watch gave says nothing to who does not trust it. */
  async followed(): Promise<MeasureRow[]> {
    const all = await this.measures();
    if ((await this.person()).watch_exercises) return all;
    const hidden = new Set((await this.db.all<{ id: number }>("SELECT measure_id AS id FROM measure_value GROUP BY measure_id HAVING bool_and(coalesce(guessed, false))")).map((r) => r.id));
    return all.filter((m) => !hidden.has(m.id));
  }

  async findMeasure(name: string, subject?: string): Promise<MeasureRow> {
    const found = await this.matchMeasure(name, subject);
    if (found) return found;
    const words = new Set(normal(`${name} ${subject ?? ""}`).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
    const rows = await this.measures();
    const close = rows.filter((m) =>
      normal(`${label(m)} ${m.aliases.join(" ")}`).split(/[^\p{L}\p{N}]+/u).some((w) => words.has(w)),
    );
    const known = (close.length ? close : rows).slice(0, 20).map(label).join(", ");
    throw new UserError(
      `Unknown measure: "${label({ name, subject })}". ` +
        (known ? `${close.length ? "Close" : "Existing"} measures: ${known}. ` : "") +
        'Use an existing measure, or declare the new one in "measures" in the same save.',
    );
  }

  private async saveMeasure(m: Save["measures"][number]): Promise<void> {
    const known = await this.matchMeasure(m.name, m.subject);
    if (known) {
      if (known.unit !== m.unit)
        throw new UserError(`"${label(known)}" is already followed in "${known.unit}". Convert the values to this unit.`);
      await this.db.all(
        "UPDATE measure SET description = ?, aliases = ?, daily = ?, domain = ? WHERE id = ?",
        m.description ?? known.description,
        JSON.stringify([...new Set([...known.aliases, ...(m.aliases ?? [])])]),
        m.daily ?? known.daily,
        m.domain === undefined ? known.domain : m.domain,
        known.id,
      );
    } else {
      if (!m.daily)
        throw new UserError(
          `New measure "${label(m)}": say in "daily" how to sum up a day with several values. sum for a distance or calories, mean for a body weight, max for a load.`,
        );
      await this.db.all(
        "INSERT INTO measure (person_id, name, subject, unit, description, aliases, daily, domain) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        this.personId, m.name, m.subject ?? null, m.unit, m.description ?? "", JSON.stringify(m.aliases ?? []), m.daily, m.domain ?? null,
      );
    }
    this.known = {};
  }

  private async mergeMeasure(from: number, into: number): Promise<void> {
    const rows = await this.measures();
    const [a, b] = [rows.find((m) => m.id === from), rows.find((m) => m.id === into)];
    if (!a || !b || a === b) throw new UserError("Cannot merge: two existing and different measures are needed.");
    if (a.unit !== b.unit) throw new UserError(`Cannot merge: different units (${a.unit}, ${b.unit}).`);
    await this.db.all("UPDATE measure_value SET measure_id = ? WHERE measure_id = ?", into, from);
    await this.db.all("UPDATE target SET measure_id = ? WHERE measure_id = ? AND NOT EXISTS (SELECT 1 FROM target WHERE measure_id = ?)", into, from, into);
    const { goals } = await this.person();
    await this.db.all("UPDATE person SET goals = ? WHERE id = ?", JSON.stringify(goals.map((g) => ({ ...g, measures: g.measures.map((m) => (m.id === from ? { ...m, id: into } : m)) }))), this.personId);
    await this.db.all("DELETE FROM measure WHERE id = ?", from);
    const names = [...b.aliases, ...a.aliases, b.subject === null ? a.name : (a.subject ?? a.name)];
    await this.db.all("UPDATE measure SET aliases = ? WHERE id = ?", JSON.stringify([...new Set(names)]), into);
    if (!rows.some((m) => m !== a && m.name === a.name))
      for (const [type, spec] of await this.layouts())
        if (spec) await this.db.all("UPDATE layout SET spec = ? WHERE person_id = ? AND type = ?", JSON.stringify(renamed(spec, (n) => (n === a.name ? b.name : n))), this.personId, type);
    this.known = {};
  }

  private async setValues(owner: "entry_id" | "planned_id", id: number, values: MeasureValueInput[]): Promise<void> {
    await this.db.all(`DELETE FROM measure_value WHERE ${owner} = ?`, id);
    for (const v of values)
      await this.db.all(
        `INSERT INTO measure_value (measure_id, ${owner}, value, low, high, series, guessed) VALUES (?, ?, ?, ?, ?, ?, false)`,
        (await this.findMeasure(v.name, v.subject)).id, id, v.value, v.low ?? null, v.high ?? null, v.group ?? null,
      );
  }

  // --- reading -------------------------------------------------------------

  private async toPlanned(rows: PlannedRow[]): Promise<Planned[]> {
    const today = await this.today();
    const sessions = rows.length ? await agreedSessions(this) : [];
    const events = rows.length ? await this.events() : [];
    return rows.map(({ said, told_on, ...row }) => {
      const agreed = sessionNamed(sessions, row.title);
      const own = row.content !== "" || row.exercises.length > 0;
      const asAgreed = !own || (row.content === (agreed?.content ?? "") && isDeepStrictEqual(row.exercises, agreed?.exercises ?? []));
      // Those of the program say nothing of a session that differs, or that still depends on how they are.
      const open = row.choices.length > 0 && row.chosen === null;
      const follows = asAgreed && !open;
      const pause = row.silence === "unknown" ? undefined : pausing(events, row);
      const state = said ?? (told_on ? "confirmed" : pause ? "paused" : row.end >= today ? "planned" : row.silence === "done" && !open ? "supposed" : "unknown");
      return {
      ...row,
      ...(own || open ? {} : { content: agreed?.content ?? "", exercises: agreed?.exercises ?? [] }),
      ...(open ? { measures: [] } : {}),
      aim: row.aim ?? (follows ? (agreed?.aim ?? null) : null),
      duration: row.duration ?? (follows ? (agreed?.duration ?? null) : null),
      told: told_on !== null,
      state,
      why: row.why || (state === "paused" ? pause!.title : ""),
      adapted: Boolean(agreed) && !open && ((!asAgreed && Boolean(agreed!.content || agreed!.exercises?.length)) || (row.duration !== null && row.duration !== (agreed!.duration ?? null))),
      };
    });
  }

  async plannedById(ids: number[]): Promise<Planned[]> {
    return ids.length ? this.toPlanned(await this.db.all<PlannedRow>(`${PLANNED_QUERY} WHERE p.person_id = ? AND p.id IN (${ids.map(() => "?").join(", ")})`, this.personId, ...ids)) : [];
  }

  async entriesById(ids: number[]): Promise<Entry[]> {
    return ids.length ? this.db.all<Entry>(`${ENTRY_QUERY} WHERE e.person_id = ? AND e.id IN (${ids.map(() => "?").join(", ")})`, this.personId, ...ids) : [];
  }

  /** The oldest first. Few enough in a life to be read at once. */
  async events(): Promise<LifeEvent[]> {
    return (this.known.events ??= await this.db.all<LifeEvent>(
      'SELECT id, title, type, start_day AS "start", end_day AS "end", effect, feeling, note, ask_on, ask, pain FROM event WHERE person_id = ? ORDER BY start_day, id', this.personId,
    ));
  }

  /** What was to be done that day, or everything the program holds when nothing says which session it was. */
  async exercisesFor(plannedId: number | null): Promise<Exercise[]> {
    if (plannedId !== null) return (await this.plannedById([plannedId]))[0]?.exercises ?? [];
    return (await agreedSessions(this)).flatMap((s) => s.exercises ?? []);
  }

  async planned(from: string, to: string): Promise<Planned[]> {
    return this.toPlanned(
      await this.db.all<PlannedRow>(
        `${PLANNED_QUERY} WHERE p.person_id = ? AND p.start_day <= ? AND p.end_day >= ? ORDER BY p.end_day, p.time NULLS FIRST, p.id`,
        this.personId, to, from,
      ),
    );
  }

  /** Items around a period whose planned volume counts, because no entry gives the measure itself. */
  async plannedWith(measureId: number, from: string, to: string): Promise<(Planned & { told_on: string | null })[]> {
    const rows = await this.db.all<PlannedRow>(
      `SELECT * FROM (${PLANNED_QUERY}
         WHERE p.id IN (SELECT planned_id FROM measure_value WHERE measure_id = ?)
           AND NOT EXISTS (SELECT 1 FROM entry e JOIN measure_value v ON v.entry_id = e.id
                           WHERE e.planned_id = p.id AND e.replaced_by IS NULL AND v.measure_id = ? AND ${BELIEVED})) AS item
       WHERE coalesce(told_on, "end") >= ? AND coalesce(told_on, "start") <= ?`,
      measureId, measureId, from, to,
    );
    return (await this.toPlanned(rows)).map((p, i) => ({ ...p, told_on: rows[i]!.told_on }));
  }

  async entries(from: string, to: string, type?: string, limit = 500): Promise<Entry[]> {
    return this.db.all<Entry>(
      `${ENTRY_QUERY} WHERE e.person_id = ? AND e.replaced_by IS NULL AND e.auto IS DISTINCT FROM 'day' AND e.day <= ? AND coalesce(e.end_day, e.day) >= ?
       ${type ? "AND e.type = ?" : ""} ORDER BY e.day DESC, e.time DESC NULLS LAST, e.id DESC LIMIT ?`,
      this.personId, to, from, ...(type ? [type] : []), limit,
    );
  }

  /** The days a watch filled, latest first. They stay out of the journal. */
  async watchDays(from: string, to: string): Promise<Entry[]> {
    const days = await this.db.all<Entry>(
      `${ENTRY_QUERY} WHERE e.person_id = ? AND e.replaced_by IS NULL AND e.auto = 'day' AND e.day BETWEEN ? AND ? ORDER BY e.day DESC, e.id`,
      this.personId, from, to,
    );
    const ignored = await this.ignored();
    if (!ignored.length) return days;
    return days.map((e) => ({ ...e, text: "", measures: e.measures.filter((m) => !ignored.includes(m.measure_id)) })).filter((e) => e.measures.length);
  }

  /** The measures a watch only worn for sport cannot fill. What the person says of them still counts. */
  private async ignored(): Promise<number[]> {
    return (await this.person()).watch === "always" ? [] : (await this.measures()).filter((m) => ALL_DAY.includes(watchKey(m))).map((m) => m.id);
  }

  /** A condition on values `v` and their entry `e`, for whoever reads them without `watchDays`. */
  async trusted(): Promise<string> {
    return `${BELIEVED} AND NOT coalesce(e.auto = 'day' AND v.measure_id IN (${[0, ...(await this.ignored())].join(", ")}), false)`;
  }

  /** The latest of yesterday and today. */
  async watchToday(): Promise<WatchToday | null> {
    const today = await this.today();
    return (await this.watchFigures(addDays(today, -1), today)).at(-1) ?? null;
  }

  /** What the watch says of each day, next to what was usual over the four weeks before. */
  async watchFigures(from: string, to: string): Promise<WatchToday[]> {
    const keys = new Map((await this.measures()).map((m) => [m.id, watchKey(m)]));
    const days = [...Map.groupBy(await this.watchDays(addDays(from, -28), to), (e) => e.day)].map(([day, entries]) => {
      const values = entries.flatMap((e) => e.measures);
      const night = values.some((v) => NIGHT.includes(keys.get(v.measure_id) ?? null));
      return { day, text: entries.map((e) => e.text).filter(Boolean).join(" "), values, unreliable: (id: number) => !night && keys.get(id) === "resting_heart_rate" };
    });
    return days
      .filter((d) => d.day >= from && d.values.length)
      .map(({ day, text, values, unreliable }) => {
        const before = days.filter((d) => d.day < day && d.day >= addDays(day, -28));
        const usual = (id: number) => {
          const known = before.filter((d) => !d.unreliable(id)).flatMap((d) => d.values.filter((v) => v.measure_id === id).map((v) => v.value));
          return known.length >= 7 ? known.reduce((sum, v) => sum + v, 0) / known.length : null;
        };
        return {
          day, text,
          values: values.map(({ measure_id: id, name, subject, unit, value }) => ({
            key: keys.get(id) ?? null, name, subject, unit, value, usual: usual(id), unreliable: unreliable(id),
          })),
        };
      })
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  /** A resting heart rate is only right after a night with the watch on. */
  async mostlyUnreliable(m: MeasureRow, from: string): Promise<boolean> {
    if (watchKey(m) !== "resting_heart_rate") return false;
    const nights = (await this.measures()).filter((x) => NIGHT.includes(watchKey(x))).map((x) => x.id);
    const row = await this.db.get<{ days: number; nights: number }>(
      `SELECT count(*)::int AS days, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM measure_value n WHERE n.entry_id = e.id AND n.measure_id IN (${[0, ...nights].join(", ")})))::int AS nights
       FROM entry e JOIN measure_value v ON v.entry_id = e.id WHERE v.measure_id = ? AND e.auto = 'day' AND e.day >= ?`, m.id, from,
    );
    return row!.nights * 2 < row!.days;
  }

  async documents(filter: { activeOnly?: boolean } = {}): Promise<Doc[]> {
    return this.db.all<Doc>(
      `${DOCUMENT_QUERY} WHERE d.person_id = ? ${filter.activeOnly ? "AND d.active" : ""} ORDER BY d.kind, d.id`, this.personId,
    );
  }
  private async document(id: number): Promise<Doc> {
    await this.mustExist("document", id, "Document");
    return (await this.db.get<Doc>(`${DOCUMENT_QUERY} WHERE d.id = ?`, id))!;
  }

  async coverage(domain: string, from: string, to: string): Promise<Map<string, "complete" | "partial">> {
    const rows = await this.db.all<{ day: string; state: "complete" | "partial" }>(
      "SELECT day, state FROM day_coverage WHERE person_id = ? AND domain = ? AND day BETWEEN ? AND ?",
      this.personId, normal(domain), from, to,
    );
    return new Map(rows.map((r) => [r.day, r.state]));
  }

  async views(): Promise<{ id: number; position: number; spec: ViewSpec }[]> {
    return this.db.all("SELECT id, position, spec FROM view WHERE person_id = ? ORDER BY position, id", this.personId);
  }

  async latestValue(measureId: number): Promise<{ value: number; low: number | null; high: number | null; estimated: boolean } | undefined> {
    return this.db.get(
      `SELECT v.value, v.low, v.high, e.estimated FROM measure_value v JOIN entry e ON e.id = v.entry_id
       WHERE v.measure_id = ? AND e.replaced_by IS NULL AND ${BELIEVED} ORDER BY e.day DESC, e.id DESC LIMIT 1`, measureId,
    );
  }

  /** What was done: an activity a source saw, a session told, or one planned and not denied. */
  private readonly ACTIVITIES = `
    SELECT e.day, e.type FROM entry e WHERE e.person_id = ? AND e.replaced_by IS NULL AND e.auto IS DISTINCT FROM 'day' AND e.auto IS DISTINCT FROM 'waiting'
      AND EXISTS (SELECT 1 FROM measure_value v JOIN measure m ON m.id = v.measure_id WHERE v.entry_id = e.id AND m.unit IN ('min', 'h', 'km', 'm'))`;

  async activeDays(from: string, to: string): Promise<string[]> {
    const told = await this.db.all<{ day: string }>(`SELECT DISTINCT day FROM (${this.ACTIVITIES}) AS done WHERE day BETWEEN ? AND ?`, this.personId, from, to);
    const planned = (await this.planned(from, to)).filter((p) => p.silence !== "unknown" && (p.state === "supposed" || p.state === "confirmed"));
    return [...new Set([...told.map((r) => r.day), ...planned.map((p) => p.end)])].filter((d) => d <= to);
  }

/** What was done, the most frequent first. */
  async activityTypes(): Promise<{ type: string; count: number }[]> {
    return this.db.all(`SELECT type, count(*)::int AS count FROM (${this.ACTIVITIES}) AS done GROUP BY type ORDER BY count DESC, type`, this.personId);
  }

  /** How many, and how many a week since the first one of the period. */
  async totals(from: string, type?: string): Promise<{ sessions: number; per_week: number }> {
    const { sessions, first } = (await this.db.get<{ sessions: number; first: string | null }>(
      `SELECT count(*)::int AS sessions, (SELECT min(day) FROM (${this.ACTIVITIES}) AS ever) AS first FROM (${this.ACTIVITIES}) AS done WHERE day >= ? ${type === undefined ? "" : "AND type = ?"}`,
      this.personId, this.personId, from, ...(type === undefined ? [] : [type]),
    ))!;
    const since = first && first > from ? first : from;
    return { sessions, per_week: Math.round((sessions / Math.max(1, (diffDays(since, await this.today()) + 1) / 7)) * 10) / 10 };
  }

  /** The only type of activity that gives a measure, when there is one. */
  async homes(): Promise<Map<number, string>> {
    const rows = await this.db.all<{ measure_id: number; type: string }>(
      `SELECT v.measure_id, min(e.type) AS type FROM measure_value v JOIN entry e ON e.id = v.entry_id
       WHERE e.person_id = ? AND e.replaced_by IS NULL AND ${BELIEVED} GROUP BY v.measure_id HAVING count(DISTINCT e.type) = 1`, this.personId,
    );
    return new Map(rows.map((r) => [r.measure_id, r.type]));
  }

  async targets(): Promise<Target[]> {
    const measures = new Map((await this.measures()).map((m) => [m.id, m]));
    const rows = await this.db.all<Omit<Target, "measure"> & { measure_id: number }>(
      'SELECT measure_id, value, max, per, by_day AS "by", start_value, start_day FROM target ORDER BY start_day, measure_id',
    );
    return rows.flatMap(({ measure_id, ...row }) => (measures.has(measure_id) ? [{ ...row, measure: measures.get(measure_id)! }] : []));
  }

  /** By type of activity. Null when the plain one is right. */
  async layouts(): Promise<Map<string, LayoutSpec | null>> {
    const rows = await this.db.all<{ type: string; spec: LayoutSpec | null }>("SELECT type, spec FROM layout WHERE person_id = ? ORDER BY type", this.personId);
    return new Map(rows.map((r) => [r.type, r.spec]));
  }

  async withCards(entries: Entry[]): Promise<Carded[]> {
    const layouts = await this.layouts();
    return entries.map((e) => ({ ...e, card: card(e.measures, layouts.get(normal(e.type))) }));
  }

  /** The types still shown the plain way, the most frequent first, with the measures there are to choose from. */
  async typesToLearn(): Promise<{ type: string; count: number; measures: string[] }[]> {
    const known = await this.layouts();
    const rows = await this.db.all<{ type: string; count: number; measures: string[] | null }>(
      `SELECT e.type, count(DISTINCT e.id)::int AS count, json_agg(DISTINCT m.name || CASE m.unit WHEN '' THEN '' ELSE ' (' || m.unit || ')' END) FILTER (WHERE m.id IS NOT NULL) AS measures
       FROM entry e LEFT JOIN measure_value v ON v.entry_id = e.id AND ${BELIEVED} LEFT JOIN measure m ON m.id = v.measure_id
       WHERE e.person_id = ? AND e.replaced_by IS NULL AND e.auto IS DISTINCT FROM 'day' GROUP BY e.type ORDER BY count DESC, e.type`, this.personId,
    );
    return rows.flatMap((r) => (r.measures && !known.has(normal(r.type)) ? [{ ...r, measures: r.measures }] : []));
  }

  async photos(): Promise<Photo[]> {
    return this.db.all(`${PHOTO_QUERY} WHERE person_id = ? ORDER BY day DESC, id DESC`, this.personId);
  }

  /** `brief` keeps, of the original words, only what is about the item. */
  async show(kind: string, id: number, brief = false): Promise<Record<string, unknown>> {
    if (kind === "entry") {
      await this.mustExist("entry", id, "Entry");
      const entry = (await this.db.get<Entry>(`${ENTRY_QUERY} WHERE e.id = ?`, id))!;
      return {
        ...entry,
        ...draw(entry, (await this.layouts()).get(normal(entry.type))),
        ...(entry.planned_id === null ? {} : { compared: await this.comparedWith(entry.planned_id, entry.measures) }),
        ...(brief ? extracts(await this.linkedMessages("entry", id), `${entry.type} ${entry.title}`, [entry.text, ...entry.measures.map((m) => `${m.name} ${m.subject ?? ""}`)].join("\n")) : { said: await this.linkedMessages("entry", id) }),
        photos: await this.db.all(`${PHOTO_QUERY} WHERE entry_id = ? ORDER BY id`, id),
      };
    }
    if (kind === "planned") {
      await this.mustExist("planned", id, "Planned item");
      const [planned] = await this.plannedById([id]);
      const entries = await this.db.all("SELECT id, title, day FROM entry WHERE planned_id = ? AND replaced_by IS NULL ORDER BY id", id);
      const said = await this.linkedMessages("planned", id);
      return { ...planned, entries, ...(brief ? extracts(said, `${planned!.type} ${planned!.title}`, [planned!.content, planned!.why, ...planned!.exercises.map((e) => e.name)].join("\n")) : { said }) };
    }
    if (kind === "document") {
      const versions = await this.db.all("SELECT at, author, body FROM document_version WHERE document_id = ? ORDER BY id DESC", id);
      return { ...(await this.document(id)), versions };
    }
    if (kind === "message") {
      await this.mustExist("message", id, "Message");
      return (await this.db.get("SELECT id, at, session, source, text, state FROM message WHERE id = ?", id))!;
    }
    if (kind === "event") {
      await this.mustExist("event", id, "Event");
      const event = (await this.events()).find((e) => e.id === id)!;
      const said = await this.linkedMessages("event", id);
      return { ...event, ...(brief ? extracts(said, [event.type, event.title, event.pain?.place].join(" "), event.note) : { said }) };
    }
    throw new UserError("Unknown kind. Use entry, planned, document, message or event.");
  }

  private async comparedWith(plannedId: number, measures: NamedValue[]): Promise<Compared[]> {
    const exercises = await this.exercisesFor(plannedId);
    return exercises.length ? (await compare(this, exercises, measures)).compared : [];
  }

  /** A save links its messages to all it wrote. What a watch recorded only belongs to the entry that took its place. */
  private async linkedMessages(kind: LinkKind, id: number): Promise<{ id: number; at: string; source: Message["source"]; text: string }[]> {
    return this.db.all(
      `SELECT m.id, m.at, m.source, m.text FROM message_link l JOIN message m ON m.id = l.message_id
       WHERE l.kind = ? AND l.ref = ? AND (m.source <> 'watch' OR NOT EXISTS (SELECT 1 FROM entry WHERE uid = m.uid) OR EXISTS (
         WITH RECURSIVE chain(id, next) AS (SELECT id, replaced_by FROM entry WHERE uid = m.uid UNION ALL SELECT e.id, e.replaced_by FROM entry e JOIN chain c ON e.id = c.next)
         SELECT 1 FROM chain JOIN entry e USING (id) WHERE ${kind === "planned" ? "e.planned_id" : "e.id"} = l.ref AND ${kind === "planned" || kind === "entry"}))
       ORDER BY m.at, m.id`,
      kind, id,
    );
  }

  async search(input: SearchInput): Promise<SearchHit[]> {
    const q = parse(searchSchema, input);
    const where = ["person_id = ?"];
    const args: Value[] = [this.personId];
    if (q.from) (where.push("day >= ?"), args.push(q.from));
    if (q.to) (where.push("day <= ?"), args.push(q.to));
    if (q.kind) (where.push("kind = ?"), args.push(q.kind));
    if (q.type) (where.push("type = ?"), args.push(q.type));
    const run = (match?: string) =>
      this.db.all<SearchHit>(
        `SELECT kind, ref AS id, day, type, text FROM search_index
         WHERE ${where.join(" AND ")} ${match ? "AND words @@ to_tsquery('simple', ?)" : ""} ORDER BY day DESC, ref DESC LIMIT ?`,
        ...args, ...(match ? [match] : []), q.limit,
      );
    const terms = indexable(q.query ?? "").split(" ").filter(Boolean).map((w) => `'${w}':*`);
    if (!terms.length) return q.query?.trim() ? [] : run();
    const strict = await run(terms.join(" & "));
    return strict.length || terms.length === 1 ? strict : run(terms.join(" | "));
  }

  /** What happened, latest first, with its figures, and the types there are to choose from. */
  async journal(input: SearchInput): Promise<Journal> {
    const hits = await this.search({ ...input, kind: "entry" });
    const entries = hits.length ? await this.db.all<Entry>(`${ENTRY_QUERY} WHERE e.id IN (${hits.map(() => "?").join(", ")}) ORDER BY e.day DESC, e.time DESC NULLS LAST, e.id DESC`, ...hits.map((h) => h.id)) : [];
    const types = await this.db.all<Journal["types"][number]>(
      "SELECT type, count(*)::int AS count FROM search_index WHERE person_id = ? AND kind = 'entry' GROUP BY type ORDER BY count DESC, type", this.personId,
    );
    return { entries: await this.withCards(entries), types };
  }

  private async index(kind: SearchKind, ref: number, day: string, type: string, text: string): Promise<void> {
    await this.db.all(
      `INSERT INTO search_index (kind, ref, person_id, day, type, text, words) VALUES (?, ?, ?, ?, ?, ?, to_tsvector('simple', ?))
       ON CONFLICT (kind, ref) DO UPDATE SET day = excluded.day, type = excluded.type, text = excluded.text, words = excluded.words`,
      kind, ref, this.personId, day, type, text, indexable(text),
    );
  }
  private async unindex(kind: SearchKind, ref: number): Promise<void> {
    await this.db.all("DELETE FROM search_index WHERE kind = ? AND ref = ?", kind, ref);
  }

  // --- writing -------------------------------------------------------------

  /** Applies everything or nothing. */
  async save(input: SaveInput, author: Author = "coach"): Promise<Record<string, unknown>> {
    const s = parseSave(input);
    return this.write(async () => {
      const { db } = this;
      const creates = [...s.entries, ...s.planned, ...s.documents, ...s.events, ...s.views, ...s.adjust].some((item) => !("id" in item || "ids" in item));
      const hash = createHash("sha256").update(JSON.stringify([author, s])).digest("hex");
      await db.all("DELETE FROM save_log WHERE at < ?", new Date(this.now().getTime() - REPEAT_MS).toISOString());
      const before = creates && (await db.get<{ result: Record<string, unknown> }>("SELECT result FROM save_log WHERE hash = ?", hash));
      if (before) return { ...before.result, already_saved: true };
      if (s.entries.some((e) => !e.replaces)) await this.refuseTwice(s.messages);

      if (s.person?.name) await db.all("UPDATE person SET name = ? WHERE id = ?", s.person.name, this.personId);
      if (s.person?.timezone) await db.all("UPDATE person SET timezone = ? WHERE id = ?", s.person.timezone, this.personId);
      if (s.person?.language) await this.setLanguage(s.person.language);
      for (const key of ["born", "sex", "height", "shape", "body", "watch", "watch_exercises"] as const) {
        const value = s.person?.[key];
        if (value !== undefined) await db.all(`UPDATE person SET ${key} = ? WHERE id = ?`, value !== null && typeof value === "object" ? JSON.stringify(value) : value, this.personId);
      }
      this.known = {};
      for (const m of s.measures) await this.saveMeasure(m);
      for (const m of s.merge_measures) await this.mergeMeasure(m.from, m.into);
      const pictures = (await inOrder(s.exercise_cards, (c) => saveCard(this, c))).filter((x) => x !== undefined);
      for (const d of s.dishes) await saveDish(this, d);
      const settled = (await inOrder(s.events, (e) => this.saveEvent(e))).filter((x) => x !== undefined);
      const [events, unsettled] = [settled.map((x) => x.id), settled.filter((x) => x.unsettled).map((x) => x.id)];
      const entries = await inOrder(s.entries, (e) => this.saveEntry(e));
      const planned = await inOrder(s.planned.flatMap(spread), (p) => this.savePlanned(p));
      await this.refuseContradictions([...planned, ...s.entries.flatMap((e) => e.planned_id ?? [])]);
      const documents = await inOrder(s.documents, (d) => this.saveDocument(d, author));
      for (const c of s.coverage) {
        if (c.state === "unknown")
          await db.all("DELETE FROM day_coverage WHERE person_id = ? AND domain = ? AND day = ?", this.personId, normal(c.domain), c.day);
        else
          await db.all(
            `INSERT INTO day_coverage (person_id, day, domain, state) VALUES (?, ?, ?, ?)
             ON CONFLICT (person_id, domain, day) DO UPDATE SET state = excluded.state`,
            this.personId, c.day, normal(c.domain), c.state,
          );
      }
      await this.settleActivities(s.messages, s.nothing, entries);
      const noted = (await inOrder([...s.entries.entries()], ([i, e]) => this.noteAsPlanned(entries[i]!, e))).filter((x) => x !== undefined);
      await correctExercises(this, s.exercises, entries);
      const views = await inOrder(s.views, (v) => this.saveView(v));
      for (const x of s.targets) await this.saveTarget(x);
      if (s.goals) await this.saveGoals(s.goals);
      for (const l of s.layouts) await this.saveLayout(l);
      if (s.program) await saveProgram(this, s.program);
      const adjusted = await adjust(this, s.adjust);
      const guesses = author === "coach" ? (await inOrder(entries, (id) => toConfirm(this, id))).flat() : [];
      for (const x of s.traits) await this.saveTrait(x, author);
      for (const id of s.remove_views) {
        await this.mustExist("view", id, "View");
        await db.all("DELETE FROM view WHERE id = ?", id);
      }
      for (const p of s.photos) {
        await this.mustExist("photo", p.id, "Photo");
        if (p.entry_id) await this.mustExist("entry", p.entry_id, "Entry");
        if (p.caption !== undefined) await db.all("UPDATE photo SET caption = ? WHERE id = ?", p.caption, p.id);
        if (p.day !== undefined) await db.all("UPDATE photo SET day = ? WHERE id = ?", p.day, p.id);
        if (p.entry_id !== undefined) await db.all("UPDATE photo SET entry_id = ? WHERE id = ?", p.entry_id, p.id);
      }
      const refs: [LinkKind, number][] = [
        ...entries.map((id): [LinkKind, number] => ["entry", id]),
        ...planned.map((id): [LinkKind, number] => ["planned", id]),
        ...documents.map((id): [LinkKind, number] => ["document", id]),
        ...events.map((id): [LinkKind, number] => ["event", id]),
      ];
      for (const id of s.messages) {
        await this.mustExist("message", id, "Message");
        await db.all("UPDATE message SET state = 'handled' WHERE id = ?", id);
        for (const [kind, ref] of refs)
          await db.all("INSERT INTO message_link (message_id, kind, ref) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", id, kind, ref);
      }
      for (const id of s.nothing) {
        await this.mustExist("message", id, "Message");
        await db.all("UPDATE message SET state = 'nothing' WHERE id = ?", id);
      }
      const saved = { entries, planned, documents, views, ...(s.events.length ? { events } : {}) };
      if (creates) await db.all("INSERT INTO save_log VALUES (?, ?, ?)", hash, this.now().toISOString(), JSON.stringify(saved));
      const missed: number[] = [];
      for (const e of s.entries) if (e.planned_id && (await this.saidMissed(e.planned_id))) missed.push(e.planned_id);
      const emptied = s.views.length || s.person?.watch !== undefined || s.person?.watch_exercises !== undefined ? await emptyViews(this) : [];
      const summary = s.adjust.length ? (await program(this))?.summary : undefined;
      const layouts = await this.layouts();
      const unlearnt = [...new Set(s.entries.filter((e) => (e.measures.length || e.dishes.length) && !layouts.has(normal(e.type))).map((e) => e.type))];
      return {
        ...saved,
        pending_messages: (await this.leftover()).map((m) => m.id),
        ...(missed.length ? { still_missed: missed } : {}),
        ...(unsettled.length ? { sessions_during: await this.sessionsDuring(unsettled, s.events.some((e) => !("id" in e)) ? null : await this.today()) } : {}),
        ...(emptied.length ? { views_without_figures: emptied } : {}),
        ...(unlearnt.length ? { types_without_layout: unlearnt } : {}),
        ...(s.adjust.length ? { planned_changed: adjusted } : {}),
        ...(!s.program && s.adjust.some((a) => a.set) && summary ? { program_summary_still_says: summary } : {}),
        ...(pictures.some((p) => p.picture) ? { pictures_chosen: Object.fromEntries(pictures.filter((p) => p.picture).map((p) => [p.name, p.picture])) } : {}),
        ...(pictures.some((p) => p.close.length) ? { pictures_not_found: pictures.filter((p) => p.close.length).map(({ name, close }) => ({ name, close })) } : {}),
        ...(noted.length ? { noted_as_planned: noted } : {}),
        ...(guesses.length ? { ask_what_the_watch_saw: guesses } : {}),
        ...(s.program ? { to_do: await unplanned(this) } : {}),
      };
    });
  }

  /** Two conversations, or a retry worded differently, must not record the same words twice. */
  private async refuseTwice(messages: number[]): Promise<void> {
    for (const id of messages) {
      const known = await this.db.all<{ id: number; title: string }>(
        `SELECT e.id, e.title FROM message_link l JOIN entry e ON e.id = l.ref AND e.replaced_by IS NULL AND e.auto IS NULL
         WHERE l.message_id = ? AND l.kind = 'entry' ORDER BY e.id`,
        id,
      );
      if (known.length)
        throw new UserError(
          `Nothing was saved: message ${id} already gave ${known.map((e) => `entry ${e.id} "${e.title}"`).join(", ")}. ` +
            `To correct it, use replaces. To add something else, send again without ${id} in messages.`,
          409,
        );
    }
  }

  private async saidMissed(plannedId: number): Promise<boolean> {
    return (await this.db.get("SELECT 1 FROM planned WHERE id = ? AND said IN ('not_done', 'cancelled')", plannedId)) !== undefined;
  }

  /** A session cannot be missed and have its distance counted. */
  private async refuseContradictions(plannedIds: number[]): Promise<void> {
    if (!plannedIds.length) return;
    const found = await this.db.get<{ planned_id: number; title: string }>(
      `SELECT e.planned_id, e.title FROM entry e JOIN planned p ON p.id = e.planned_id JOIN measure_value v ON v.entry_id = e.id
       WHERE e.planned_id IN (${plannedIds.map(() => "?").join(", ")}) AND e.replaced_by IS NULL AND p.said IN ('not_done', 'cancelled')
         AND v.measure_id IN (SELECT measure_id FROM measure_value WHERE planned_id = p.id)`,
      ...plannedIds,
    );
    if (found)
      throw new UserError(
        `Contradiction: planned item ${found.planned_id} is said to be not done or cancelled, but the entry "${found.title}" linked to it counts its volume. ` +
          `If the session took place, set said to null. If not, replace the entry (replaces) without these measures, or with planned_id set to null if it was something else.`,
      );
  }

  private async saveEntry(e: Save["entries"][number]): Promise<number> {
    const day = e.day ?? (await this.today());
    if (e.end_day && e.end_day < day) throw new UserError(`"${e.title}" ends before it starts.`);
    if (e.planned_id) await this.mustExist("planned", e.planned_id, "Planned item");
    let plannedId = e.planned_id;
    if (e.replaces) {
      await this.mustExist("entry", e.replaces, "Entry");
      const old = (await this.db.get<{ planned_id: number | null; replaced_by: number | null }>(
        "SELECT planned_id, replaced_by FROM entry WHERE id = ?", e.replaces,
      ))!;
      if (old.replaced_by) throw new UserError(`Entry ${e.replaces} was already replaced by ${old.replaced_by}. Correct that one.`);
      if (plannedId === undefined) plannedId = old.planned_id;
    }
    const served = e.dishes.length ? await eaten(this, e.dishes) : [];
    const told = new Set((await inOrder(e.measures, (m) => this.findMeasure(m.name, m.subject))).map((m) => m.id));
    const added = [];
    for (const m of served) if (!told.has((await this.findMeasure(m.name, m.subject)).id)) added.push(m);
    const id = await this.insert(
      `INSERT INTO entry (person_id, type, title, day, end_day, time, text, data, estimated, planned_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      this.personId, e.type, e.title, day, e.end_day ?? null, e.time ?? null, e.text ?? "", JSON.stringify({ ...e.data, ...(e.dishes.length ? { dishes: e.dishes } : {}) }),
      e.estimated ?? added.length > 0, plannedId ?? null, this.now().toISOString(),
    );
    await this.setValues("entry_id", id, [...e.measures, ...added]);
    await this.index("entry", id, day, e.type, [e.title, e.text, ...e.dishes.map((d) => d.name)].filter(Boolean).join("\n"));
    if (e.replaces) await this.supersede(e.replaces, id);
    return id;
  }

  /** The exercises of the session, as told: they take the place of what a watch recognised. */
  private async noteAsPlanned(id: number, { as_planned, except, measures, title }: Save["entries"][number]): Promise<{ entry_id: number; exercises: string[] } | undefined> {
    if (!as_planned) return undefined;
    const { planned_id, day } = (await this.db.get<{ planned_id: number | null; day: string }>("SELECT planned_id, day FROM entry WHERE id = ?", id))!;
    const [planned] = planned_id === null ? [] : await this.plannedById([planned_id]);
    if (planned?.choices.length && planned.chosen === null) throw new UserError(`"${planned.title}" has several ways to go: say which one it was with \`choose\`, in the planned item.`);
    const agreed = sessionNamed(await agreedSessions(this), planned?.title ?? title);
    const session = planned ?? agreed;
    if (!session) throw new UserError(`"${title}": nothing planned to go by. Give its planned_id, or the title of a session of the program.`);
    for (const m of measures)
      if (DETAILS.includes(watchKey(await this.findMeasure(m.name, m.subject)))) throw new UserError(`"${title}": with \`as_planned\`, the figures of an exercise go in \`except\`, not in \`measures\`.`);
    const exercises = done(agreed && isDeepStrictEqual(session.exercises, agreed.exercises) ? await asLately(this, agreed.title, day) : (session.exercises ?? []), except);
    return exercises.length ? { entry_id: id, exercises: await noteExercises(this, id, exercises) } : undefined;
  }

  private async supersede(old: number, id: number): Promise<void> {
    await this.db.all("UPDATE entry SET replaced_by = ? WHERE id = ?", id, old);
    const details = new Set((await this.measures()).filter((m) => DETAILS.includes(watchKey(m))).map((m) => m.id));
    const checked = await this.db.get("SELECT 1 FROM entry WHERE id = ? AND data->>'checked' IS NOT NULL", id);
    if (details.size && !checked) {
      const values = await this.db.all<Detail>("SELECT measure_id, value, guessed FROM measure_value WHERE entry_id = ? ORDER BY id", old);
      await this.addDetails(id, values.filter((v) => details.has(v.measure_id)));
    }
    const { data } = (await this.db.get<{ data: Entry["data"] }>("SELECT data FROM entry WHERE id = ?", old))!;
    const kept = Object.fromEntries(["checked", "gear"].filter((k) => k in data).map((k) => [k, data[k]]));
    await this.db.all("UPDATE entry SET data = ?::jsonb || data WHERE id = ?", JSON.stringify(kept), id);
    await this.db.all("UPDATE photo SET entry_id = ? WHERE entry_id = ?", id, old);
    await this.db.all(
      `INSERT INTO message_link SELECT message_id, 'entry', ?::int FROM message_link WHERE kind = 'entry' AND ref = ?
       ON CONFLICT DO NOTHING`,
      id, old,
    );
    await this.unindex("entry", old);
  }

  /** What the coach wrote stays; the types a source gave follow, or a sport would show twice. */
  private async setLanguage(language: Language): Promise<void> {
    await this.db.all("UPDATE person SET language = ? WHERE id = ?", language, this.personId);
    const kinds = await this.db.all<{ kind: string }>("SELECT DISTINCT data->>'kind' AS kind FROM entry WHERE auto IN ('activity', 'waiting')");
    for (const { kind } of kinds) {
      const type = subjectName(kind, language);
      for (const other of LANGUAGE_CODES)
        await this.db.all("INSERT INTO layout SELECT person_id, ?, spec FROM layout WHERE person_id = ? AND type = ? ON CONFLICT DO NOTHING", normal(type), this.personId, normal(subjectName(kind, other)));
      await this.db.all("UPDATE search_index SET type = ? WHERE kind = 'entry' AND ref IN (SELECT id FROM entry WHERE auto IN ('activity', 'waiting') AND data->>'kind' = ?)", type, kind);
      await this.db.all("UPDATE entry SET type = ? WHERE auto IN ('activity', 'waiting') AND data->>'kind' = ?", type, kind);
    }
  }

  /** The coach filed these activities: what it wrote takes the place of what the source had put in the journal. */
  private async settleActivities(messages: number[], nothing: number[], written: number[]): Promise<void> {
    if (!messages.length && !nothing.length) return;
    const days = new Map<number, string>();
    for (const id of written) days.set(id, (await this.db.get<{ day: string }>("SELECT day FROM entry WHERE id = ?", id))!.day);
    const automatic = (id: number) =>
      this.db.all<{ id: number; day: string }>(
        "SELECT e.id, e.day FROM message_link l JOIN entry e ON e.id = l.ref WHERE l.message_id = ? AND l.kind = 'entry' AND e.auto IS NOT NULL AND e.replaced_by IS NULL", id,
      );
    const free = [...written];
    for (const message of messages)
      for (const { id, day } of await automatic(message)) {
        const by = free.find((w) => days.get(w) === day) ?? free[0] ?? written[0];
        if (by === undefined) await this.db.all("UPDATE entry SET auto = 'activity' WHERE id = ?", id);
        else {
          await this.supersede(id, by);
          if (free.includes(by)) free.splice(free.indexOf(by), 1);
        }
      }
    for (const message of nothing)
      for (const { id } of await automatic(message)) {
        await this.db.all("DELETE FROM message_link WHERE kind = 'entry' AND ref = ?", id);
        await this.unindex("entry", id);
        await this.db.all("DELETE FROM entry WHERE id = ?", id);
      }
  }

  async savePlanned(input: PlannedInput): Promise<number> {
    let { id } = input;
    let old: OldPlanned | undefined;
    if (id !== undefined) {
      await this.mustExist("planned", id, "Planned item");
      old = await this.db.get<OldPlanned>("SELECT * FROM planned WHERE id = ?", id);
    }
    const start = (input.start ?? old?.start_day)!;
    // Moving the start alone moves a one-day item as a whole.
    const spans = old !== undefined && old.end_day !== old.start_day && old.end_day >= start;
    const end = input.end ?? (input.start && !spans ? input.start : old!.end_day);
    const title = (input.title ?? old?.title)!;
    if (end < start) throw new UserError(`"${title}" ends before it starts.`);
    const type = (input.type ?? old?.type)!;
    const choices = (input.choices === undefined ? old?.choices : input.choices) ?? [];
    const picked = input.choose === undefined ? undefined : choices[input.choose - 1];
    if (input.choose !== undefined && !picked) throw new UserError(`"${title}" has ${choices.length} choices: ${choices.map((c, i) => `${i + 1}, ${c.if}`).join("; ") || "none"}.`);
    // What was picked becomes the content of the day.
    const own = picked && !picked.rest ? { content: picked.content ?? (picked.exercises ? "" : picked.title), exercises: picked.exercises ?? [], measures: picked.measures ?? [], aim: picked.aim ?? null, duration: picked.duration ?? null } : {};
    const { content: words = old?.content, exercises: steps = old?.exercises, measures, aim = old?.aim ?? null, duration = old?.duration ?? null } = { ...own, ...given(input) };
    const [content, exercises] = [words ?? "", steps ?? []];
    const said = input.said !== undefined ? input.said : picked?.rest ? "cancelled" : picked && old?.said === "cancelled" ? null : (old?.said ?? null);
    const row: Value[] = [
      title, type, start, end,
      input.time === undefined ? (old?.time ?? null) : input.time,
      content,
      JSON.stringify(exercises),
      (input.silence ?? old?.silence)!,
      said,
      (input.why === undefined ? (picked?.rest ? picked.if : picked && old?.chosen && old.choices[old.chosen - 1]?.rest ? null : old?.why) : input.why) ?? "",
      JSON.stringify(choices),
      picked ? input.choose! : input.choices === undefined ? (old?.chosen ?? null) : null,
      aim, duration,
    ];
    if (id === undefined)
      id = await this.insert(
        "INSERT INTO planned (title, type, start_day, end_day, time, content, exercises, silence, said, why, choices, chosen, aim, duration, person_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ...row, this.personId,
      );
    else
      await this.db.all(
        "UPDATE planned SET title = ?, type = ?, start_day = ?, end_day = ?, time = ?, content = ?, exercises = ?, silence = ?, said = ?, why = ?, choices = ?, chosen = ?, aim = ?, duration = ? WHERE id = ?",
        ...row, id,
      );
    if (measures) await this.setValues("planned_id", id, measures);
    await this.index("planned", id, end, type, [title, row[9], aim, content, ...exercises.map(describeExercise), ...choices.map((c) => `${c.if}: ${c.title}`)].filter(Boolean).join("\n"));
    return id;
  }

  /** `unsettled` when the sessions it covers may have to change again: not for a note, a feeling, or a pain that eases. */
  private async saveEvent(input: Save["events"][number]): Promise<{ id: number; unsettled: boolean } | undefined> {
    const id = "id" in input ? input.id : undefined;
    if (id !== undefined) await this.mustExist("event", id, "Event");
    const old = id === undefined ? undefined : (await this.events()).find((e) => e.id === id);
    this.known = {};
    if (id !== undefined && "remove" in input && input.remove) {
      await this.db.all("DELETE FROM message_link WHERE kind = 'event' AND ref = ?", id);
      await this.unindex("event", id);
      await this.db.all("DELETE FROM event WHERE id = ?", id);
      return undefined;
    }
    const start = input.start ?? old?.start ?? (await this.today());
    // Moving the start alone moves a one-day event as a whole.
    const end = input.end !== undefined ? input.end : !old || (input.start && old.end === old.start) ? start : old.end;
    const [title, type, note] = [(input.title ?? old?.title)!, input.type ?? old?.type ?? "", input.note ?? old?.note ?? ""];
    if (end !== null && end < start) throw new UserError(`"${title}" ends before it starts.`);
    const today = await this.today();
    const pain = input.pain === undefined ? (old?.pain ?? null) : input.pain && painAfter(old?.pain ?? null, input.pain, end !== null && end < today ? end : start > today ? start : today);
    const row: Value[] = [title, type, start, end, (input.effect ?? old?.effect)!, note, input.ask_on === undefined ? (old?.ask_on ?? null) : input.ask_on, input.feeling === undefined ? (old?.feeling ?? null) : input.feeling, input.ask ?? old?.ask ?? "", JSON.stringify(pain)];
    const saved = id ?? (await this.insert("INSERT INTO event (title, type, start_day, end_day, effect, note, ask_on, feeling, ask, pain, person_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", ...row, this.personId));
    if (id !== undefined) await this.db.all("UPDATE event SET title = ?, type = ?, start_day = ?, end_day = ?, effect = ?, note = ?, ask_on = ?, feeling = ?, ask = ?, pain = ? WHERE id = ?", ...row, id);
    await this.index("event", saved, start, type, [title, note, pain?.place].filter(Boolean).join("\n"));
    this.known = {};
    const levels = pain?.levels ?? [];
    const worse = levels.length > 1 && levels.at(-1)!.level > levels.at(-2)!.level && !isDeepStrictEqual(levels, old?.pain?.levels);
    return { id: saved, unsettled: !old || old.start !== start || old.end !== end || old.effect !== (input.effect ?? old.effect) || worse };
  }

  /** The sessions an event falls on, so that the coach settles them at once. Without a known end, or when it only changed, only the next ones. */
  private async sessionsDuring(ids: number[], from: string | null): Promise<{ planned: number; title: string; start: string; end: string; state: PlannedState }[]> {
    const found = new Map<number, Planned>();
    const today = await this.today();
    for (const e of (await this.events()).filter((x) => ids.includes(x.id) && x.effect !== "none"))
      for (const p of await this.planned(e.start, e.end ?? addDays(e.start > today ? e.start : today, OPEN_DAYS))) if (p.silence !== "unknown" && p.state !== "cancelled" && p.state !== "confirmed" && (from === null || p.end >= from)) found.set(p.id, p);
    return [...found.values()].slice(0, 30).map(({ id, title, start, end, state }) => ({ planned: id, title, start, end, state }));
  }

  private async saveDocument(input: Save["documents"][number], author: Author): Promise<number> {
    let id = "id" in input ? input.id : undefined;
    const old = id === undefined ? undefined : await this.document(id);
    const body = "replace" in input && input.replace ? patched(old!, input.replace) : input.body;
    const rewritten = body !== undefined && body !== old?.body;
    if (rewritten && author === "coach" && old?.author === "person" && !("read_version" in input && input.read_version === old.version))
      throw new UserError(
        `The person changed "${old.title}" themselves. Start from their version, then send again with "read_version": ${old.version}. Their version:\n${old.body}`,
        409,
      );
    const doc = {
      kind: input.kind ?? old!.kind,
      title: input.title ?? old!.title,
      body: body ?? old!.body,
    };
    const row: Value[] = [
      doc.kind,
      doc.title,
      input.load ?? old!.load,
      input.active ?? old?.active ?? true,
      input.from === undefined ? (old?.from ?? null) : input.from,
      input.to === undefined ? (old?.to ?? null) : input.to,
      input.review_on === undefined ? (old?.review_on ?? null) : input.review_on,
    ];
    if (id === undefined)
      id = await this.insert(
        "INSERT INTO document (kind, title, load, active, from_day, to_day, review_on, person_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ...row, this.personId,
      );
    else
      await this.db.all(
        "UPDATE document SET kind = ?, title = ?, load = ?, active = ?, from_day = ?, to_day = ?, review_on = ? WHERE id = ?",
        ...row, id,
      );
    if (rewritten)
      await this.db.all(
        "INSERT INTO document_version (document_id, body, author, at) VALUES (?, ?, ?, ?)", id, doc.body, author, this.now().toISOString(),
      );
    if (("purge_history" in input && input.purge_history) || (rewritten && old?.to_rewrite)) {
      await this.db.all(
        "DELETE FROM document_version WHERE document_id = ? AND id < (SELECT max(id) FROM document_version WHERE document_id = ?)", id, id,
      );
      await this.db.all("UPDATE document SET to_rewrite = false WHERE id = ?", id);
    }
    await this.index("document", id, await this.today(), doc.kind, `${doc.title}\n${doc.body}`);
    return id;
  }

  private async saveView(v: Save["views"][number]): Promise<number> {
    if ("name" in v.spec) await this.findMeasure(v.spec.name, v.spec.subject);
    if (v.id !== undefined) {
      await this.mustExist("view", v.id, "View");
      await this.db.all("UPDATE view SET spec = ?, position = coalesce(?, position) WHERE id = ?", JSON.stringify(v.spec), v.position ?? null, v.id);
      return v.id;
    }
    const { last } = (await this.db.get<{ last: number }>("SELECT coalesce(max(position), 0) AS last FROM view WHERE person_id = ?", this.personId))!;
    return this.insert("INSERT INTO view (person_id, position, spec) VALUES (?, ?, ?)", this.personId, v.position ?? last + 1, JSON.stringify(v.spec));
  }

  private async saveTarget({ name, subject, value, max, per, by }: Save["targets"][number]): Promise<void> {
    const measure = await this.findMeasure(name, subject);
    if (value === null) return void (await this.db.all("DELETE FROM target WHERE measure_id = ?", measure.id));
    if (typeof max === "number" && max <= value) throw new UserError(`The target of "${name}" needs a max above its value.`);
    const start = await currentValue(this, measure, per ?? null);
    await this.db.all(
      `INSERT INTO target (measure_id, value, max, per, by_day, start_value, start_day) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (measure_id) DO UPDATE SET value = excluded.value, max = excluded.max, per = excluded.per, by_day = excluded.by_day,
         start_day = CASE WHEN target.start_value IS NULL THEN excluded.start_day ELSE target.start_day END, start_value = coalesce(target.start_value, excluded.start_value)`,
      measure.id, value, max ?? null, per ?? null, by ?? null, start, await this.today(),
    );
  }

  /** The whole list each time. A measure without a side to go to would say nothing. */
  private async saveGoals(goals: NonNullable<Save["goals"]>): Promise<void> {
    const aimed = (await this.targets()).filter((x) => x.per === null).map((x) => x.measure.id);
    const linked = await inOrder(goals, async ({ title, measures, strength }): Promise<Person["goals"][number]> => ({
      title, strength,
      measures: await inOrder(measures, async ({ name, subject, better }) => {
        const m = await this.findMeasure(name, subject);
        const side = better ?? (watchKey(m) === "vo2_max" ? "up" : null);
        if (side === null && !aimed.includes(m.id)) throw new UserError(`Goal "${title}": say where "${name}" should go, with \`better\`: "up" or "down". Only a target without \`per\` says it by itself.`);
        return { id: m.id, better: side };
      }),
    }));
    await this.db.all("UPDATE person SET goals = ? WHERE id = ?", JSON.stringify(linked), this.personId);
    this.known = {};
  }

  traits(): Promise<Trait[]> {
    return this.db.all("SELECT id, topic, name, value, author, at FROM trait WHERE person_id = ? ORDER BY id", this.personId);
  }

  /** One value per name. What the person wrote themselves only changes for who has read it. */
  private async saveTrait({ name, value, topic, was }: Save["traits"][number], author: Author): Promise<void> {
    const old = (await this.traits()).find((x) => normal(x.name) === normal(name));
    if (old && author === "coach" && old.author === "person" && value !== old.value && was !== old.value)
      throw new UserError(`The person wrote "${old.name}: ${old.value}" themselves. To change it, send again with "was": ${JSON.stringify(old.value)}.`, 409);
    if (value === null) {
      if (!old) throw new UserError(`Nothing is known under "${name}".`, 404);
      await this.db.all("DELETE FROM trait WHERE id = ?", old.id);
    } else if (old)
      await this.db.all(
        "UPDATE trait SET name = ?, value = ?, topic = ?, author = ?, at = ? WHERE id = ?",
        name, value, topic ?? old.topic, value === old.value ? old.author : author, this.now().toISOString(), old.id,
      );
    else
      await this.db.all(
        "INSERT INTO trait (person_id, topic, name, value, author, at) VALUES (?, ?, ?, ?, ?, ?)",
        this.personId, topic ?? "", name, value, author, this.now().toISOString(),
      );
  }

  /** Written with the names of the measures as they are, so that reading needs no guess. */
  private async saveLayout({ type, spec }: Save["layouts"][number]): Promise<void> {
    const measures = await this.measures();
    const named = (name: string) => {
      const known = measures.find((m) => normal(m.name) === normal(name)) ?? measures.find((m) => m.subject === null && m.aliases.some((a) => normal(a) === normal(name)));
      if (!known) throw new UserError(`Layout of "${type}": no measure is called "${name}". Use the name alone, without its subject, or create it in measures.`);
      return known.name;
    };
    await this.db.all(
      "INSERT INTO layout (person_id, type, spec) VALUES (?, ?, ?) ON CONFLICT (person_id, type) DO UPDATE SET spec = excluded.spec",
      this.personId, normal(type), spec && JSON.stringify(renamed(spec, named)),
    );
  }

  // --- watch ---------------------------------------------------------------

  /**
   * Activities go straight into the journal. The recent ones also wait, like messages, for the coach to say what they
   * were, and so do those of a day with something told, planned or given by another source: until then they count for nothing.
   */
  async saveActivities(source: string, activities: Activity[], recent: boolean): Promise<void> {
    if (!activities.length) return;
    await this.write(async () => {
      const { db } = this;
      const { language, watch_exercises } = await this.person();
      const seen = new Set((await db.all<{ uid: string }>("SELECT uid FROM source_seen WHERE uid LIKE ?", `${source}-activity-%`)).map((r) => r.uid));
      const refused = await this.refusedMeasures();
      const waiting = new Map(
        (await db.all<{ uid: string; id: number }>(
          "SELECT uid, id FROM message m WHERE source = 'watch' AND state = 'pending' AND NOT EXISTS (SELECT 1 FROM message_link WHERE message_id = m.id)",
        )).map((m) => [m.uid, m.id]),
      );
      for (const a of activities) {
        const uid = `${source}-activity-${a.id}`;
        let message = waiting.get(uid);
        if (seen.has(uid) && message === undefined) {
          await this.completeActivity(uid, a.values.filter((v) => DETAILS.includes(v.key) && !refused(v)));
          continue;
        }
        const unsure = (await db.get(
          `SELECT 1 FROM entry WHERE person_id = ? AND day = ? AND replaced_by IS NULL AND (auto IS NULL OR (auto <> 'day' AND data->>'source' <> ?))
           UNION ALL SELECT 1 FROM planned WHERE person_id = ? AND start_day <= ? AND end_day >= ? AND silence <> 'unknown' AND said IS DISTINCT FROM 'cancelled' LIMIT 1`,
          this.personId, a.day, source, this.personId, a.day, a.day,
        )) !== undefined;
        await db.all("INSERT INTO source_seen VALUES (?) ON CONFLICT DO NOTHING", uid);
        if ((recent || unsure) && message === undefined)
          message = await this.insert(
            "INSERT INTO message (person_id, uid, at, session, source, text, state) VALUES (?, ?, ?, 'watch', 'watch', ?, 'pending')",
            this.personId, uid, this.now().toISOString(), [a.text, watch_exercises && a.recognised].filter(Boolean).join("\n"),
          );
        const type = subjectName(a.kind, language);
        const title = a.name || type.charAt(0).toUpperCase() + type.slice(1);
        const id = await this.insert(
          `INSERT INTO entry (person_id, type, title, day, time, text, data, estimated, uid, auto, created_at) VALUES (?, ?, ?, ?, ?, '', ?, false, ?, ?, ?)`,
          this.personId, type, title, a.day, a.time ?? null, JSON.stringify({ source, id: a.id, kind: a.kind }), uid, unsure ? "waiting" : "activity", this.now().toISOString(),
        );
        for (const v of a.values)
          if (!refused(v)) await db.all("INSERT INTO measure_value (measure_id, entry_id, value, guessed) VALUES (?, ?, ?, ?)", await this.watchMeasure(v), id, v.value!, DETAILS.includes(v.key));
        await this.index("entry", id, a.day, type, `${title}\n${type}`);
        if (message !== undefined) await db.all("INSERT INTO message_link (message_id, kind, ref) VALUES (?, 'entry', ?)", message, id);
      }
    });
  }

  /** Gives a known activity, or what the coach wrote in its place, the details it lacks. */
  private async completeActivity(uid: string, values: WatchValue[]): Promise<void> {
    if (!values.length) return;
    const last = await this.db.get<{ id: number; checked: boolean }>(
      `WITH RECURSIVE chain(id, next) AS (SELECT id, replaced_by FROM entry WHERE uid = ? UNION ALL SELECT e.id, e.replaced_by FROM entry e JOIN chain c ON e.id = c.next)
       SELECT id, (SELECT data->>'checked' IS NOT NULL FROM entry WHERE id = chain.id) AS checked FROM chain WHERE next IS NULL`, uid,
    );
    if (!last) return;
    const details = await inOrder(values, async (v): Promise<Detail> => ({ measure_id: await this.watchMeasure(v), value: v.value!, guessed: true }));
    // What the person said these exercises were stays.
    if (last.checked) return;
    await this.addDetails(last.id, details);
    for (const d of details)
      await this.db.all("UPDATE measure_value SET guessed = true WHERE entry_id = ? AND measure_id = ? AND value = ? AND guessed IS NULL", last.id, d.measure_id, d.value);
  }

  /** Details under a name the entry already uses are left out: what was told wins. */
  private async addDetails(entry: number, values: Detail[]): Promise<void> {
    const names = new Map((await this.measures()).map((m) => [m.id, m.name]));
    const told = new Set((await this.db.all<{ measure_id: number }>("SELECT measure_id FROM measure_value WHERE entry_id = ?", entry)).map((v) => names.get(v.measure_id)));
    for (const v of values)
      if (!told.has(names.get(v.measure_id))) await this.db.all("INSERT INTO measure_value (measure_id, entry_id, value, guessed) VALUES (?, ?, ?, ?)", v.measure_id, entry, v.value, v.guessed);
  }

  /** The figures the person erased. */
  private async refusedMeasures(): Promise<(v: WatchValue) => boolean> {
    const erased = new Set((await this.db.all<{ uid: string }>("SELECT uid FROM source_seen WHERE uid LIKE 'measure-%'")).map((r) => r.uid));
    return (v) => LANGUAGE_CODES.some((l) => erased.has(unwanted(watchName(v, l))));
  }

  /** The figures of each day, stored as they are. When two sources give the same one, the first keeps the day. */
  async saveDays(source: string, days: WatchDay[]): Promise<void> {
    if (!days.length) return;
    await this.write(async () => {
      const { db } = this;
      const refused = await this.refusedMeasures();
      const range = [days[0]!.day, days.at(-1)!.day];
      const seen = new Set((await db.all<{ uid: string }>("SELECT uid FROM source_seen WHERE uid LIKE ?", `${source}-day-%`)).map((r) => r.uid));
      const taken = new Set(
        (await db.all<{ day: string; measure_id: number }>(
          "SELECT e.day, v.measure_id FROM entry e JOIN measure_value v ON v.entry_id = e.id WHERE e.auto = 'day' AND e.day BETWEEN ? AND ? AND e.uid NOT LIKE ?", ...range, `${source}-%`,
        )).map((r) => `${r.day} ${r.measure_id}`),
      );
      type Known = { id: number; uid: string; data: { hashes?: Record<string, string>; texts?: Record<string, string> }; replaced_by: number | null };
      const known = new Map((await db.all<Known>("SELECT id, uid, data, replaced_by FROM entry WHERE auto = 'day' AND day BETWEEN ? AND ?", ...range)).map((e) => [e.uid, e]));
      for (const { day, sources } of days) {
        const uid = `${source}-day-${day}`;
        const old = known.get(uid);
        if (seen.has(uid) || old?.replaced_by) continue;
        const [hashes, texts] = [{ ...old?.data.hashes }, { ...old?.data.texts }];
        const changed: WatchValue[] = [];
        for (const [name, part] of Object.entries(sources)) {
          const values = part.values.filter((v) => !refused(v));
          const hash = createHash("sha256").update(JSON.stringify([values, part.text])).digest("base64url").slice(0, 16);
          if (hashes[name] === hash) continue;
          hashes[name] = hash;
          texts[name] = part.text;
          changed.push(...values);
        }
        if (old && isDeepStrictEqual({ hashes, texts }, old.data)) continue;
        const row: Value[] = [Object.values(texts).filter(Boolean).join(" "), JSON.stringify({ hashes, texts })];
        let id = old?.id;
        if (id === undefined)
          id = await this.insert(
            "INSERT INTO entry (text, data, person_id, type, title, day, estimated, uid, auto, created_at) VALUES (?, ?, ?, 'watch', 'Watch', ?, false, ?, 'day', ?)",
            ...row, this.personId, day, uid, this.now().toISOString(),
          );
        else await db.all("UPDATE entry SET text = ?, data = ? WHERE id = ?", ...row, id);
        for (const v of changed) {
          const measure = await this.watchMeasure(v);
          if (taken.has(`${day} ${measure}`)) continue;
          if (old) await db.all("DELETE FROM measure_value WHERE entry_id = ? AND measure_id = ?", id, measure);
          await db.all("INSERT INTO measure_value (measure_id, entry_id, value) VALUES (?, ?, ?)", measure, id, v.value!);
        }
      }
    });
  }

  /** The measure the person already follows under this name, in any language, or a new one named in theirs. */
  async watchMeasure(v: WatchValue, suffixed = false): Promise<number> {
    const { language } = await this.person();
    const names = [language, ...LANGUAGE_CODES.filter((l) => l !== language)].map((l) => watchName(v, l, suffixed));
    const subjects = DETAILS.includes(v.key) ? this.wordsFor(v, names) : [];
    // An exercise may have been kept in the words of the source under a name in the person's language.
    for (const { name, subject } of [...names, ...names.flatMap(({ name }) => subjects.map((subject) => ({ name, subject })))]) {
      const known = await this.matchMeasure(name, subject);
      if (!known) continue;
      if (known.unit !== v.unit && !suffixed) return this.watchMeasure(v, true);
      await this.settleDetail(known, v, names);
      return known.id;
    }
    const [{ name, subject }, ...others] = names as [WatchName, ...WatchName[]];
    const aliases = [...new Set(others.map((o) => o.subject ?? o.name))].filter((a) => a !== (subject ?? name));
    await this.saveMeasure(parse(measureSchema, { name, subject, aliases, unit: v.unit, daily: v.daily, description: v.description }));
    const created = (await this.matchMeasure(name, subject))!;
    await this.settleDetail(created, v, names);
    return created.id;
  }

  private wordsFor(v: WatchValue, names: WatchName[]): string[] {
    return [...new Set([...names.map((n) => n.subject ?? ""), (v.subject ?? "").replaceAll("_", " ")])].filter(Boolean);
  }

  /** An exercise takes its name in the language of its measure, unless someone gave it another, and keeps its muscle. */
  private async settleDetail(known: MeasureRow, v: WatchValue, names: WatchName[]): Promise<void> {
    if (!DETAILS.includes(v.key)) return;
    // A source may write one exercise in two ways, which are one in the person's language.
    const words = new Set(this.wordsFor(v, names).map(normal));
    const twin = (await this.measures()).find((m) => m.id !== known.id && m.name === known.name && m.unit === known.unit && m.subject !== null && words.has(normal(m.subject)));
    if (twin) {
      await this.db.all("DELETE FROM measure_value v USING measure_value kept WHERE v.measure_id = ? AND kept.measure_id = ? AND kept.entry_id = v.entry_id AND kept.value = v.value", twin.id, known.id);
      await this.mergeMeasure(twin.id, known.id);
      known = (await this.measures()).find((m) => m.id === known.id)!;
    }
    const wanted = (names.find((n) => normal(n.name) === normal(known.name)) ?? names[0]!).subject ?? null;
    const theirs = known.subject !== null && known.subject !== wanted && this.wordsFor(v, names).some((n) => normal(n) === normal(known.subject!));
    const part = known.part ?? v.part ?? null;
    if (!theirs && part === known.part) return;
    const aliases = theirs ? [...new Set([...known.aliases, known.subject!])].filter((a) => a !== wanted) : known.aliases;
    await this.db.all("UPDATE measure SET subject = ?, aliases = ?, part = ? WHERE id = ?", theirs ? wanted : known.subject, JSON.stringify(aliases), part, known.id);
    this.known = {};
  }

  // --- copies --------------------------------------------------------------

  async backedUp(): Promise<void> {
    await this.db.transaction(async () => {
      await this.db.all("DELETE FROM backup_run");
      await this.db.all("INSERT INTO backup_run (at) VALUES (?)", this.now().toISOString());
    });
  }

  // --- photos --------------------------------------------------------------

  async addPhoto(bytes: Uint8Array, day?: string, caption = ""): Promise<Photo> {
    const image = cleanImage(bytes);
    if (!image) throw new UserError("This format is not supported. Use a JPEG, PNG or WebP photo.", 415, "photo_format");
    const id = await this.insert(
      "INSERT INTO photo (person_id, mime, day, caption, created_at, bytes) VALUES (?, ?, ?, ?, ?, ?)",
      this.personId, image.mime, day ?? (await this.today()), caption, this.now().toISOString(), image.bytes,
    );
    return (await this.db.get<Photo>(`${PHOTO_QUERY} WHERE id = ?`, id))!;
  }

  async readPhoto(id: number): Promise<{ mime: string; bytes: Uint8Array }> {
    await this.mustExist("photo", id, "Photo");
    return (await this.db.get<{ mime: string; bytes: Uint8Array }>("SELECT mime, bytes FROM photo WHERE id = ?", id))!;
  }

  // --- forgetting ----------------------------------------------------------

  /** A layout must not go on naming a measure, or a type of activity, that was erased. */
  private async forgetInLayouts(types: Set<string>): Promise<void> {
    const drop = (type: string) => this.db.all("DELETE FROM layout WHERE person_id = ? AND type = ?", this.personId, type);
    if (types.size) {
      const left = new Set((await this.db.all<{ type: string }>("SELECT DISTINCT type FROM entry WHERE person_id = ?", this.personId)).map((r) => normal(r.type)));
      for (const type of types) if (!left.has(type)) await drop(type);
    }
    const names = new Set((await this.measures()).map((m) => m.name));
    for (const [type, spec] of await this.layouts()) {
      const kept = spec && only(spec, names);
      if (isDeepStrictEqual(kept, spec)) continue;
      if (!kept) await drop(type);
      else await this.db.all("UPDATE layout SET spec = ? WHERE person_id = ? AND type = ?", JSON.stringify(kept), this.personId, type);
    }
  }

  /** Really erases, words of origin included, and says what may still repeat the fact. */
  async forget(input: ForgetInput): Promise<Forgotten> {
    const f = parse(forgetSchema, input);
    const { db } = this;
    return this.write(async () => {
      const flagged = new Set<number>();
      const related: Forgotten["from_the_same_words"] = [];
      const unsettled = new Set<number>();
      const messages = new Set(f.messages);
      const days: string[] = [];
      const types = new Set<string>();
      const hadPhotos = (await this.photos()).length > 0;
      const drop = async (kind: LinkKind, id: number, what: string) => {
        await this.mustExist(kind, id, what);
        for (const m of await this.linkedMessages(kind, id)) messages.add(m.id);
        await db.all("DELETE FROM message_link WHERE kind = ? AND ref = ?", kind, id);
        await this.unindex(kind, id);
        // The watch still has that day, and would bring it back.
        if (kind === "entry") await db.all("INSERT INTO source_seen SELECT uid FROM entry WHERE id = ? AND uid IS NOT NULL ON CONFLICT DO NOTHING", id);
        // Where a target started was worked out from what is being erased.
        if (kind === "entry" || kind === "planned")
          await db.all(
            `UPDATE target SET start_value = NULL WHERE EXISTS (SELECT 1 FROM measure_value v JOIN ${kind} o ON o.id = v.${kind}_id
             WHERE o.id = ? AND v.measure_id = target.measure_id AND o.${kind === "entry" ? "day" : "start_day"} <= target.start_day)`, id,
          );
        await db.all(`DELETE FROM ${kind} WHERE id = ?`, id);
      };
      for (const id of f.documents) await drop("document", id, "Document");
      for (const id of f.photos) {
        await this.mustExist("photo", id, "Photo");
        await db.all("DELETE FROM photo WHERE id = ?", id);
      }
      for (const id of f.entries) {
        await this.mustExist("entry", id, "Entry");
        const chain = await db.all<{ id: number; type: string; day: string; planned_id: number | null }>(
          `WITH RECURSIVE chain(id) AS (SELECT ?::int UNION SELECT e.id FROM entry e JOIN chain c ON e.replaced_by = c.id)
           SELECT id, type, day, planned_id FROM entry WHERE id IN (SELECT id FROM chain)`,
          id,
        );
        const settled = chain.find((e) => e.id === id)!.planned_id;
        if (settled && !f.planned.includes(settled)) unsettled.add(settled);
        for (const link of chain) {
          days.push(link.day);
          types.add(normal(link.type));
          await db.all("DELETE FROM photo WHERE entry_id = ?", link.id);
          await drop("entry", link.id, "Entry");
        }
      }
      for (const id of f.planned) {
        const row = await db.get<{ end_day: string }>("SELECT end_day FROM planned WHERE id = ?", id);
        if (row) days.push(row.end_day);
        await drop("planned", id, "Planned item");
      }
      for (const id of f.events) {
        const event = (await this.events()).find((e) => e.id === id);
        if (event) days.push(event.start, ...(event.end ? [event.end] : []));
        await drop("event", id, "Event");
      }
      for (const id of messages) {
        await this.mustExist("message", id, "Message");
        for (const d of await db.all<{ ref: number }>("SELECT ref FROM message_link WHERE message_id = ? AND kind = 'document'", id))
          flagged.add(d.ref);
        for (const kind of ["entry", "planned", "event"] as const)
          related.push(
            ...(await db.all<{ id: number; title: string }>(
              `SELECT t.id, t.title FROM message_link l JOIN ${kind} t ON t.id = l.ref WHERE l.message_id = ? AND l.kind = ? ORDER BY t.id`, id, kind,
            )).map((item) => ({ kind, ...item })),
          );
        await this.unindex("message", id);
        await db.all("DELETE FROM message WHERE id = ?", id);
      }
      for (const id of f.measures) {
        await this.mustExist("measure", id, "Measure");
        await forgetInDishes(this, id);
        const { name, subject, aliases } = (await this.measures()).find((m) => m.id === id)!;
        for (const m of [{ name, subject }, ...aliases.map((a) => (subject === null ? { name: a, subject } : { name, subject: a }))])
          await db.all("INSERT INTO source_seen VALUES (?) ON CONFLICT DO NOTHING", unwanted(m));
        await db.all("DELETE FROM measure WHERE id = ?", id);
        this.known = {};
      }
      await this.forgetInLayouts(types);
      // The build was read in the photos.
      if (f.photos.length || f.entries.length) await db.all("UPDATE person SET shape = NULL WHERE id = ? AND ? AND NOT EXISTS (SELECT 1 FROM photo WHERE person_id = person.id)", this.personId, hadPhotos);
      const documents = await this.documents();
      for (const d of documents) if (d.from && days.some((day) => day >= d.from! && day <= (d.to ?? day))) flagged.add(d.id);
      for (const id of flagged) await db.all("UPDATE document SET to_rewrite = true WHERE id = ?", id);
      return {
        from_the_same_words: related,
        planned_to_settle: [...unsettled],
        documents_to_rewrite: documents.filter((d) => flagged.has(d.id)).map(({ id, kind, title }) => ({ id, kind, title })),
        reminder: "Look for the erased words with search too: another text may repeat them. Search does not cover the program and the traits: list both, and correct them (purge_history for the program).",
      };
    });
  }
}

/** What is left of a layout once some measures are gone. Null when it says nothing any more. */
function only({ card, blocks }: LayoutSpec, names: Set<string>): LayoutSpec | null {
  const known = (i: LayoutItem) => (typeof i === "string" ? names.has(i) : names.has(i.divide) && names.has(i.by));
  const left = blocks.flatMap((b): LayoutSpec["blocks"] => {
    if (b.type === "text") return [b];
    if (b.type === "bars") return known(b.measure) ? [b] : [];
    const block = b.type === "table" ? { ...b, measures: b.measures.filter(known) } : { ...b, measures: b.measures.filter(known) };
    return block.measures.length ? [block] : [];
  });
  const first = card?.filter(known) ?? [];
  return left.some((b) => b.type !== "text") || first.length || isDeepStrictEqual(left, blocks) ? { ...(first.length ? { card: first } : {}), blocks: left.length ? left : [{ type: "text" }] } : null;
}

/** The same layout, with the name of each measure changed. */
function renamed(spec: LayoutSpec, change: (name: string) => string): LayoutSpec {
  const item = (i: LayoutItem): LayoutItem => (typeof i === "string" ? change(i) : { ...i, divide: change(i.divide), by: change(i.by) });
  const blocks = spec.blocks.map((b): LayoutSpec["blocks"][number] =>
    b.type === "text" ? b : b.type === "bars" ? { ...b, title: b.title ?? b.measure, measure: change(b.measure) } : b.type === "table" ? { ...b, measures: b.measures.map(change) } : { ...b, measures: b.measures.map(item) },
  );
  return { ...spec, ...(spec.card ? { card: spec.card.map(item) } : {}), blocks };
}

interface WatchName {
  name: string;
  subject: string | undefined;
}
const watchName = ({ key, subject, of }: { key: WatchKey; subject?: string | undefined; of?: string }, language: Language, suffixed = false): WatchName => {
  const { measures, suffix } = LANGUAGES[language].watch;
  return { name: suffixed ? `${measures[key]} ${suffix}` : measures[key], subject: subject && subjectName(subject, language, of) };
};
/** A sport in the person's language when it is a common one, otherwise in the words of the source. */
const subjectName = (kind: string, language: Language, of?: string) => {
  const { subjects, compose } = LANGUAGES[language].watch;
  return subjects[kind] ?? (of === undefined ? kind.replaceAll("_", " ") : compose(kind, of, subjects));
};
/** What an activity is made of. It follows the activity when the coach files it, without having to be copied. */
export const DETAILS: (WatchKey | null)[] = ["muscle_sets", "exercise_load", "exercise_sets", "exercise_reps"];
/** Which of the watch's figures a measure holds, whatever the language it was named in. */
export const watchKey = (m: MeasureRow): WatchKey | null => {
  const names = new Set([m.name, ...m.aliases].map(normal));
  const known = (key: WatchKey) => LANGUAGE_CODES.some((l) => [false, true].some((suffixed) => names.has(normal(watchName({ key }, l, suffixed).name))));
  return (Object.keys(LANGUAGES.en.watch.measures) as WatchKey[]).find(known) ?? null;
};

/** A figure the person erased: it stops coming from the watch until they connect it again. */
const unwanted = (m: { name: string; subject?: string | null | undefined }) => `measure-${normal(label(m))}`;

type Save = ReturnType<typeof parseSave>;
/** A figure of an exercise, as a source gave it. */
interface Detail {
  measure_id: number;
  value: number;
  guessed: boolean | null;
}
/** What puts a session on hold: something in life that covers it whole. */
export const pausing = (events: LifeEvent[], { start, end }: { start: string; end: string }) =>
  events.find((e) => e.effect === "pause" && e.start <= start && (e.end === null || e.end >= end));

/** How far to look when nobody knows when it ends. */
const OPEN_DAYS = 9;

/** One figure a day: said again, it takes the place of the first. */
function painAfter(old: Pain | null, { place = old?.place, side = old?.side ?? null, level, day }: NonNullable<Save["events"][number]["pain"]>, today: string): Pain {
  if (!place) throw new UserError("Say where it hurts: `place`.");
  const on = day ?? today;
  const levels = level === undefined ? (old?.levels ?? []) : [...(old?.levels ?? []).filter((l) => l.day !== on), { day: on, level }].sort((a, b) => a.day.localeCompare(b.day));
  return { place, side, levels };
}

/** The same text with some passages changed. */
function patched({ id, title, body }: Doc, changes: { old: string; new: string }[]): string {
  return changes.reduce((text, change) => {
    const times = text.split(change.old).length - 1;
    if (times !== 1) throw new UserError(`"${title}" [document ${id}]: the passage "${change.old.slice(0, 80)}" is there ${times} times. Copy it exactly, long enough to be found once.`);
    return text.replace(change.old, () => change.new);
  }, body);
}

const given = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

interface OldPlanned {
  title: string;
  type: string;
  start_day: string;
  end_day: string;
  time: string | null;
  content: string;
  exercises: Exercise[];
  silence: string;
  said: string | null;
  why: string;
  choices: Choice[];
  chosen: number | null;
  aim: string | null;
  duration: string | null;
}

async function inOrder<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (const item of items) results.push(await work(item));
  return results;
}

/** A tool that does not know a key yet sends its content as text. */
function unpacked(value: unknown): unknown {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function parseSave(input: SaveInput) {
  const given = input !== null && typeof input === "object" && !Array.isArray(input);
  return parse(saveSchema, given ? Object.fromEntries(Object.entries(input).map(([key, value]) => [key, unpacked(value)])) : input);
}

type PlannedInput = { id?: number | undefined } & Partial<z.output<typeof plannedItem>>;

/** One request can create the same session every week, or change several at once. */
function spread(p: ReturnType<typeof parseSave>["planned"][number]): PlannedInput[] {
  if ("ids" in p) {
    const { ids, ...change } = p;
    return ids.map((id) => ({ id, ...change }));
  }
  if ("id" in p) return [p];
  const { repeat_weeks = 1, ...item } = p;
  return Array.from({ length: repeat_weeks }, (_, week) => ({
    ...item,
    start: addDays(item.start, 7 * week),
    ...(item.end ? { end: addDays(item.end, 7 * week) } : {}),
  }));
}
