import { isDeepStrictEqual } from "node:util";
import { card, renamed } from "../page/layout.ts";
import { addDays, diffDays, localDay } from "../time.ts";
import { type Value, Db } from "./db.ts";
import { cleanImage } from "./image.ts";
import type { AgreedSession, Carded, Doc, Entry, Journal, LifeEvent, MeasureRow, Message, Person, Photo, Planned, PlannedState, SearchHit, Target, Trait, WatchToday } from "./model.ts";
import { type Exercise, type LayoutSpec, type MeasureValueInput, type MessageInput, type Save, type SearchInput, type ViewSpec, UserError, messageSchema, parse, searchSchema } from "./schemas.ts";
import { ALL_DAY, indexable, isNote, label, NIGHT, normal, sessionNamed, undecided, watchKey } from "./vocabulary.ts";

export type LinkKind = "entry" | "planned" | "document" | "event";
type SearchKind = LinkKind | "message";

/** A condition on values `v`: what a watch recognised of the exercises only counts for those who trust it. */
export const BELIEVED = "(NOT coalesce(v.guessed, false) OR (SELECT watch_exercises FROM person LIMIT 1))";
/** An entry neither replaced, nor from a watch and still to be filed. */
export const COUNTS = "e.replaced_by IS NULL AND e.auto IS DISTINCT FROM 'waiting'";

/** The figures attached to a row, in one query whatever the number of rows. */
const valuesOf = (owner: "entry_id" | "planned_id", row: string) => `
  (SELECT coalesce(json_agg(json_build_object(
     'measure_id', v.measure_id, 'name', m.name, 'subject', m.subject, 'unit', m.unit, 'daily', m.daily,
     'value', v.value, 'low', v.low, 'high', v.high, 'group', v.series, 'guessed', coalesce(v.guessed, false)) ORDER BY v.id), '[]'::json)
   FROM measure_value v JOIN measure m ON m.id = v.measure_id WHERE v.${owner} = ${row}.id AND ${BELIEVED}) AS measures`;
export const ENTRY_QUERY = `
  SELECT e.id, e.type, e.title, e.day, e.end_day, e.time, e.text, e.data, e.estimated, e.planned_id, e.replaced_by, e.auto,
         ${valuesOf("entry_id", "e")}
  FROM entry e`;
const PLANNED_QUERY = `
  SELECT p.id, p.title, p.type, p.start_day AS "start", p.end_day AS "end", p.time, p.aim, p.duration, p.content, p.exercises, p.silence, p.said, p.why, p.choices, p.chosen, p.instead_of,
         (SELECT min(e.day) FROM entry e WHERE e.planned_id = p.id AND e.replaced_by IS NULL) AS told_on,
         (SELECT e.id FROM entry e WHERE e.planned_id = p.id AND e.replaced_by IS NULL ORDER BY e.day, e.id LIMIT 1) AS entry_id,
         ${valuesOf("planned_id", "p")}
  FROM planned p`;
const DOCUMENT_QUERY = `
  SELECT d.id, d.kind, d.title, d.load, d.active, d.from_day AS "from", d.to_day AS "to", d.review_on,
         d.to_rewrite, v.body, v.author, v.id AS version, v.at AS updated_at
  FROM document d JOIN document_version v
    ON v.id = (SELECT max(id) FROM document_version WHERE document_id = d.id)`;
export const PHOTO_QUERY = "SELECT id, mime, day, caption, entry_id FROM photo";

/** One figure given by an entry. */
export type Told = { measure_id: number; day: string; type: string; value: number; low: number | null; high: number | null; estimated: boolean; guessed: boolean };
/** `given`: the measures its own entries already give. */
type PlannedFigures = Planned & { told_on: string | null; given: number[] };
interface Figures {
  ids: Set<number>;
  from: string;
  told: Map<number, Told[]>;
  planned: PlannedFigures[];
}

type PlannedRow = Omit<Planned, "state"> & { said: PlannedState | null };

export class Store {
  readonly db: Db;
  readonly personId = 1;
  private readonly clock: () => Date;
  /** Read on almost every call, so kept until something here changes them. */
  private known: { person?: Person; measures?: MeasureRow[]; events?: LifeEvent[]; sessions?: AgreedSession[]; ignored?: number[] } = {};
  private read: { changes: number; figures?: Figures; coverage?: Map<string, { day: string; state: "complete" | "partial" }[]> } = { changes: 0 };

  constructor(db: Db, clock: () => Date = () => new Date()) {
    this.db = db;
    this.clock = clock;
  }

  // --- small helpers -------------------------------------------------------

  async insert(sql: string, ...args: Value[]): Promise<number> {
    return (await this.db.get<{ id: number }>(`${sql} RETURNING id`, ...args))!.id;
  }
  /** One writer at a time: two conversations cannot both record the same message. */
  async write<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(async () => {
        await this.db.all("SELECT pg_advisory_xact_lock(4213, ?)", this.personId);
        return work();
      });
    } finally {
      this.changed();
    }
  }
  async mustExist(table: string, id: number, what: string): Promise<void> {
    if (!(await this.db.get(`SELECT 1 FROM ${table} WHERE id = ? AND person_id = ?`, id, this.personId)))
      throw new UserError(`${what} ${id} does not exist.`, 404);
  }

  /** What was kept in memory may be out of date. */
  changed(): void {
    this.known = {};
  }
  now(): Date {
    return this.clock();
  }
  async person(): Promise<Person> {
    return (this.known.person ??= (await this.db.get<Person>("SELECT name, timezone, language, born, sex, height, shape, body, watch, watch_exercises, morning, meeting, goals FROM person WHERE id = ?", this.personId))!);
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

  async matchMeasure(name: string, subject: string | undefined | null): Promise<MeasureRow | undefined> {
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

  async saveMeasure(m: Save["measures"][number]): Promise<void> {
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
    this.changed();
  }

  async mergeMeasure(from: number, into: number): Promise<void> {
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
    this.changed();
  }

  async setValues(owner: "entry_id" | "planned_id", id: number, values: MeasureValueInput[]): Promise<void> {
    await this.db.all(`DELETE FROM measure_value WHERE ${owner} = ?`, id);
    for (const v of values)
      await this.db.all(
        `INSERT INTO measure_value (measure_id, ${owner}, value, low, high, series, guessed) VALUES (?, ?, ?, ?, ?, ?, false)`,
        (await this.findMeasure(v.name, v.subject)).id, id, v.value, v.low ?? null, v.high ?? null, v.group ?? null,
      );
  }

  // --- reading -------------------------------------------------------------

  /** The sessions agreed, without the rest: each planned item of the same name shows theirs until it has its own content. */
  async agreedSessions(): Promise<AgreedSession[]> {
    return (this.known.sessions ??= (await this.db.get<{ sessions: AgreedSession[] | null }>("SELECT spec->'sessions' AS sessions FROM program WHERE person_id = ? ORDER BY id DESC LIMIT 1", this.personId))?.sessions ?? []);
  }

  private async toPlanned(rows: PlannedRow[]): Promise<Planned[]> {
    const today = await this.today();
    const sessions = rows.length ? await this.agreedSessions() : [];
    const events = rows.length ? await this.events() : [];
    return rows.map(({ said, ...row }) => {
      const agreed = sessionNamed(sessions, row.title);
      const own = row.content !== "" || row.exercises.length > 0;
      const asAgreed = !own || (row.content === (agreed?.content ?? "") && isDeepStrictEqual(row.exercises, agreed?.exercises ?? []));
      // Those of the program say nothing of a session that differs, or that still depends on how they are.
      const open = undecided(row);
      const follows = asAgreed && !open;
      const pause = row.silence === "unknown" ? undefined : pausing(events, row);
      const state = said ?? (row.told_on ? "confirmed" : pause ? "paused" : row.end >= today ? "planned" : row.silence === "done" && !open ? "supposed" : "unknown");
      return {
      ...row,
      ...(own || open ? {} : { content: agreed?.content ?? "", exercises: agreed?.exercises ?? [] }),
      ...(open ? { measures: [] } : {}),
      aim: row.aim ?? (follows ? (agreed?.aim ?? null) : null),
      duration: row.duration ?? (follows ? (agreed?.duration ?? null) : null),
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
      'SELECT id, title, type, start_day AS "start", end_day AS "end", effect, feeling, note, ask_on, ask, pain, coalesce(about, CASE WHEN jsonb_typeof(pain) = \'object\' THEN \'sport\' ELSE \'both\' END) AS about FROM event WHERE person_id = ? ORDER BY start_day, id', this.personId,
    ));
  }

  /** What was to be done that day, or everything the program holds when nothing says which session it was. */
  async exercisesFor(plannedId: number | null): Promise<Exercise[]> {
    if (plannedId !== null) return (await this.plannedById([plannedId]))[0]?.exercises ?? [];
    return (await this.agreedSessions()).flatMap((s) => s.exercises ?? []);
  }

  async planned(from: string, to: string): Promise<Planned[]> {
    return this.toPlanned(
      await this.db.all<PlannedRow>(
        `${PLANNED_QUERY} WHERE p.person_id = ? AND p.start_day <= ? AND p.end_day >= ? ORDER BY p.end_day, p.time NULLS FIRST, p.id`,
        this.personId, to, from,
      ),
    );
  }

  /** Reads many measures at once, before `figures` is asked for each. */
  async gather(ids: number[], from: string): Promise<void> {
    const kept = this.reading().figures;
    if (kept && kept.from <= from && ids.every((id) => kept.ids.has(id))) return;
    if (ids.length) this.reading().figures = { ids: new Set(ids), from, ...(await this.readFigures(ids, from)) };
  }

  /** What was told of a measure from a day on, and the planned items whose volume counts because no entry gives the measure itself. */
  async figures(id: number, from: string): Promise<{ told: Told[]; planned: PlannedFigures[] }> {
    const kept = this.reading().figures;
    const { told, planned } = kept?.ids.has(id) && kept.from <= from ? kept : await this.readFigures([id], from);
    return { told: (told.get(id) ?? []).filter((r) => r.day >= from), planned: planned.filter((p) => (p.told_on ?? p.end) >= from && !p.given.includes(id) && p.measures.some((v) => v.measure_id === id)) };
  }

  private async readFigures(ids: number[], from: string): Promise<Pick<Figures, "told" | "planned">> {
    const wanted = ids.join(", ");
    const told = await this.db.all<Told>(
      `SELECT v.measure_id, e.day, e.type, v.value, v.low, v.high, e.estimated OR coalesce(v.guessed, false) AS estimated, coalesce(v.guessed, false) AS guessed
       FROM measure_value v JOIN entry e ON e.id = v.entry_id
       WHERE v.measure_id IN (${wanted}) AND ${COUNTS} AND ${await this.trusted()} AND e.day >= ? ORDER BY e.day, e.time NULLS FIRST, e.id, v.id`, from,
    );
    const rows = await this.db.all<PlannedRow & { given: number[] }>(
      `SELECT item.*, (SELECT coalesce(json_agg(DISTINCT v.measure_id), '[]'::json) FROM entry e JOIN measure_value v ON v.entry_id = e.id
                       WHERE e.planned_id = item.id AND e.replaced_by IS NULL AND ${BELIEVED}) AS given
       FROM (${PLANNED_QUERY} WHERE p.id IN (SELECT planned_id FROM measure_value WHERE measure_id IN (${wanted}))) AS item
       WHERE coalesce(told_on, "end") >= ? ORDER BY id`, from,
    );
    return { told: Map.groupBy(told, (r) => r.measure_id), planned: (await this.toPlanned(rows)).map((p, i) => ({ ...p, told_on: rows[i]!.told_on, given: rows[i]!.given })) };
  }

  /** What was read since the last change. */
  private reading() {
    if (this.read.changes !== this.db.changes) this.read = { changes: this.db.changes };
    return this.read;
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
    return (this.known.ignored ??= (await this.person()).watch === "always" ? [] : (await this.measures()).filter((m) => ALL_DAY.includes(watchKey(m))).map((m) => m.id));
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
  async document(id: number): Promise<Doc> {
    await this.mustExist("document", id, "Document");
    return (await this.db.get<Doc>(`${DOCUMENT_QUERY} WHERE d.id = ?`, id))!;
  }

  async coverage(domain: string, from: string, to: string): Promise<Map<string, "complete" | "partial">> {
    const kept = (this.reading().coverage ??= new Map<string, { day: string; state: "complete" | "partial" }[]>());
    const rows = kept.get(normal(domain)) ?? await this.db.all<{ day: string; state: "complete" | "partial" }>("SELECT day, state FROM day_coverage WHERE person_id = ? AND domain = ?", this.personId, normal(domain));
    kept.set(normal(domain), rows);
    return new Map(rows.filter((r) => r.day >= from && r.day <= to).map((r) => [r.day, r.state]));
  }

  /** Those of figures, from older versions, are left aside: Stats shows every figure. */
  async views(): Promise<{ id: number; position: number; spec: ViewSpec }[]> {
    const all = await this.db.all<{ id: number; position: number; spec: ViewSpec }>("SELECT id, position, spec FROM view WHERE person_id = ? ORDER BY position, id", this.personId);
    return all.filter((v) => ["calendar", "list", "text"].includes(v.spec.type));
  }

  async latestValue(measureId: number): Promise<{ value: number; low: number | null; high: number | null; estimated: boolean } | undefined> {
    return this.db.get(
      `SELECT v.value, v.low, v.high, e.estimated FROM measure_value v JOIN entry e ON e.id = v.entry_id
       WHERE v.measure_id = ? AND e.replaced_by IS NULL AND ${BELIEVED} ORDER BY e.day DESC, e.id DESC LIMIT 1`, measureId,
    );
  }

  /** One value for each day, from the latest. */
  async dailyMeans(measureId: number): Promise<{ day: string; value: number }[]> {
    return this.db.all(
      `SELECT e.day, avg(v.value)::float8 AS value FROM measure_value v JOIN entry e ON e.id = v.entry_id
       WHERE v.measure_id = ? AND e.replaced_by IS NULL AND ${BELIEVED} GROUP BY e.day ORDER BY e.day DESC`, measureId,
    );
  }

  /** What was done: an activity a source saw, a session told, or one planned and not denied. */
  private readonly ACTIVITIES = `
    SELECT e.day, e.type FROM entry e WHERE e.person_id = ? AND ${COUNTS} AND e.auto IS DISTINCT FROM 'day'
      AND EXISTS (SELECT 1 FROM measure_value v JOIN measure m ON m.id = v.measure_id WHERE v.entry_id = e.id AND m.unit IN ('min', 'h', 'km', 'm'))`;

  async activeDays(from: string, to: string): Promise<string[]> {
    const told = await this.db.all<{ day: string }>(`SELECT DISTINCT day FROM (${this.ACTIVITIES}) AS done WHERE day BETWEEN ? AND ?`, this.personId, from, to);
    const planned = (await this.planned(from, to)).filter((p) => p.silence !== "unknown" && !isNote(p) && (p.state === "supposed" || p.state === "confirmed"));
    return [...new Set([...told.map((r) => r.day), ...planned.map((p) => p.end)])].filter((d) => d <= to);
  }

/** What was done, the most frequent first. */
  async activityTypes(): Promise<{ type: string; count: number }[]> {
    return this.db.all(`SELECT type, count(*)::int AS count FROM (${this.ACTIVITIES}) AS done GROUP BY type ORDER BY count DESC, type`, this.personId);
  }

  /** What was done beside the plan. */
  async unplanned(from: string): Promise<{ day: string; type: string }[]> {
    return this.db.all(`${this.ACTIVITIES} AND e.planned_id IS NULL AND e.day >= ?`, this.personId, from);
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

  /** What answers a session goes by the name of that session, wherever it shows. */
  async namesOf(entries: Pick<Entry, "title" | "planned_id">[]): Promise<string[]> {
    const ids = entries.flatMap((e) => e.planned_id ?? []);
    const titles = new Map(ids.length ? (await this.db.all<{ id: number; title: string }>(`SELECT id, title FROM planned WHERE id IN (${ids.map(() => "?").join(", ")})`, ...ids)).map((p) => [p.id, p.title]) : []);
    return entries.map((e) => (e.planned_id !== null && titles.get(e.planned_id)) || e.title);
  }

  async withCards(entries: Entry[]): Promise<Carded[]> {
    const layouts = await this.layouts();
    const names = await this.namesOf(entries);
    return entries.map((e, i) => ({ ...e, name: names[i]!, card: card(e.measures, layouts.get(normal(e.type))) }));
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

  /** A save links its messages to all it wrote. What a watch recorded only belongs to the entry that took its place. */
  async linkedMessages(kind: LinkKind, id: number): Promise<{ id: number; at: string; source: Message["source"]; text: string }[]> {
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

  async index(kind: SearchKind, ref: number, day: string, type: string, text: string): Promise<void> {
    await this.db.all(
      `INSERT INTO search_index (kind, ref, person_id, day, type, text, words) VALUES (?, ?, ?, ?, ?, ?, to_tsvector('simple', ?))
       ON CONFLICT (kind, ref) DO UPDATE SET day = excluded.day, type = excluded.type, text = excluded.text, words = excluded.words`,
      kind, ref, this.personId, day, type, text, indexable(text),
    );
  }
  async unindex(kind: SearchKind, ref: number): Promise<void> {
    await this.db.all("DELETE FROM search_index WHERE kind = ? AND ref = ?", kind, ref);
  }

  traits(): Promise<Trait[]> {
    return this.db.all("SELECT id, topic, name, value, about, author, at FROM trait WHERE person_id = ? ORDER BY id", this.personId);
  }

  // --- copies --------------------------------------------------------------

  async backedUp(): Promise<void> {
    await this.db.transaction(async () => {
      await this.db.all("DELETE FROM backup_run");
      await this.db.all("INSERT INTO backup_run (at) VALUES (?)", this.now().toISOString());
    });
  }

  async lastBackup(): Promise<string | null> {
    return (await this.db.get<{ at: string | null }>("SELECT max(at) AS at FROM backup_run"))?.at ?? null;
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
}

/** What puts a session on hold: something in life that covers it whole. */
export const pausing = (events: LifeEvent[], { start, end }: { start: string; end: string }) =>
  events.find((e) => e.effect === "pause" && e.start <= start && (e.end === null || e.end >= end));
