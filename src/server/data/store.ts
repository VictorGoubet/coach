import { LANGUAGES } from "../../languages/index.ts";
import { card } from "../page/layout.ts";
import { addDays, diffDays, localDay } from "../time.ts";
import { type Value, Db } from "./db.ts";
import { cleanImage } from "./image.ts";
import { type Kind, type Label, Labels, LABELS_QUERY, measureId, measureRow, refOf } from "./labels.ts";
import type { AgreedSession, Author, Carded, Doc, Entry, Journal, LifeEvent, MeasureRow, Message, Person, Photo, Planned, SearchHit, Target, Trait, Unsorted, WatchToday, WatchedDay } from "./model.ts";
import { APART, type FigureRow, MOMENT_QUERY, type MomentRow, Reader, ROUTINE_QUERY, type RoutineRow, TOLD, type Trust, whereOf } from "./moments.ts";
import { WORN, believed } from "./schema.ts";
import { type Exercise, type LayoutSpec, type MessageInput, type SearchInput, UserError, messageSchema, parse, searchSchema } from "./schemas.ts";
import { codeOf, indexable, NIGHT, normal, watchKey, WRITTEN } from "./vocabulary.ts";

/** One figure that counts, on its day. */
export interface Told {
  /** What gave it. Null for a figure of a day. */
  moment: number | null;
  day: string;
  type: string | null;
  /** The set, the lap or the round. */
  part: number | null;
  value: number;
  low: number | null;
  high: number | null;
  estimated: boolean;
  guessed: boolean;
  planned: boolean;
  /** Only planned, and nobody gave the true one. */
  assumed: boolean;
}
interface CountedRow extends Omit<Told, "type" | "estimated" | "guessed" | "planned"> {
  measure: number;
  of: number | null;
  type: number | null;
  trust: Trust;
}
/** A measure of something, and what gives it. */
interface Use {
  measure: number;
  of: number | null;
  type: number | null;
  guessed: boolean;
}
export interface NoteRow {
  id: number;
  code: string | null;
  topic: string;
  title: string;
  text: string;
  recall: Doc["load"];
  from_day: string | null;
  to_day: string | null;
  back_on: string | null;
  ended: string | null;
  to_check: boolean;
  tags: number[];
  /** The write that made it as it is, and whether it was taken back. */
  save: number | null;
  undone: boolean;
  author: Author | null;
  at: string | null;
  version: number | null;
}
/** Read on almost every call, so kept until something changes them. */
interface Known {
  person?: Person;
  labels?: Labels;
  routines?: RoutineRow[];
  reader?: Reader;
  events?: LifeEvent[];
  measures?: MeasureRow[];
  uses?: Use[];
  tagged?: Map<number, Set<number>>;
  notes?: NoteRow[];
  coverage?: { day: string; value: number }[];
}
interface Read {
  from: string;
  rows: Map<number, CountedRow[]>;
}

const listed = (names: string[]) => [...new Set(names)].slice(0, 20).join(", ");

/** A longer note is a text to read, no longer a fact in a few words. */
const A_FACT = 200;

const DONE = `s.state IN ('done', 'unsorted') AND s.kind <> 'event' AND m.one_of IS NULL AND ${TOLD}`;
const DID = `s.kind = 'activity' AND s.code IS DISTINCT FROM 'rest' AND m.one_of IS NULL`;
const MOMENTS = "moments(?) s JOIN moment m ON m.id = s.id JOIN label l ON l.id = s.type";
/** Without a type, nothing is said of it. */
const TYPE = "CASE WHEN l.code = 'other' THEN '' ELSE l.name END";
/** Its author is the last one who changed its text, not its date or its place. */
const NOTE_QUERY = `
  SELECT n.id, t.code, t.name AS topic, n.title, n.text, n.recall, n.from_day, n.to_day, n.back_on, n.ended, n.to_check, ARRAY(SELECT label FROM tag WHERE note = n.id ORDER BY label) AS tags, w.save, coalesce(w.undone, false) AS undone, w.author, w.at, w.version
  FROM note n JOIN label t ON t.id = n.topic LEFT JOIN LATERAL (
    SELECT w.id AS save, w.undone, w.author, w.at, c.id AS version FROM change c JOIN save w ON w.id = c.save
    WHERE c.kind = 'note' AND c.ref = n.id AND c.was->'row'->>'text' IS DISTINCT FROM n.text ORDER BY c.id DESC LIMIT 1) w ON true ORDER BY n.id`;
export const PHOTO_QUERY = "SELECT id, mime, day, caption, moment FROM photo";

export class Store {
  readonly db: Db;
  private readonly clock: () => Date;
  private known: Known = {};
  private changes = 0;
  private read: Read | undefined;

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
    return this.db.transaction(async () => {
      await this.db.all("SELECT pg_advisory_xact_lock(4213, 1)");
      return work();
    });
  }
  async mustExist(table: string, id: number, what: string): Promise<void> {
    if (!(await this.db.get(`SELECT 1 FROM ${table} WHERE id = ?`, id))) throw new UserError(`${what} ${id} does not exist.`, 404);
  }
  /** What was read since the last change. */
  private get kept(): Known {
    if (this.changes !== this.db.changes) {
      this.changes = this.db.changes;
      this.known = {};
      this.read = undefined;
    }
    return this.known;
  }
  now(): Date {
    return this.clock();
  }
  async person(): Promise<Person> {
    if (this.kept.person) return this.kept.person;
    const { goals, ...row } = (await this.db.get<Omit<Person, "goals"> & { goals: { title: string; text: string; targets: { measure: number; of: number | null; better: "up" | "down" | null; load: boolean }[] }[] }>(
      `SELECT name, timezone, language, born, sex, shape, body, watch, watch_exercises, morning, meeting,
         (SELECT v.value FROM value v JOIN label l ON l.id = v.measure WHERE l.kind = 'measure' AND l.code = 'height' AND v.moment IS NULL ORDER BY v.day DESC, v.id DESC LIMIT 1) AS height,
         (SELECT coalesce(json_agg(json_build_object('title', g.title, 'text', g.text, 'targets',
            (SELECT coalesce(json_agg(json_build_object('measure', t.measure, 'of', t.of, 'better', t.better, 'load', l.code IS NOT DISTINCT FROM 'exercise_load' AND t.of IS NULL) ORDER BY t.id), '[]'::json) FROM target t JOIN label l ON l.id = t.measure WHERE t.goal = g.id)
          ) ORDER BY g.rank, g.id), '[]'::json) FROM goal g) AS goals
       FROM person`))!;
    return (this.kept.person = {
      ...row,
      goals: goals.map(({ title, text, targets }) => ({ title, text, strength: targets.some((t) => t.load), measures: targets.filter((t) => !t.load).map((t) => ({ id: measureId(t.measure, t.of), better: t.better })) })),
    });
  }
  async today(): Promise<string> {
    return localDay(this.now(), (await this.person()).timezone);
  }
  async labels(): Promise<Labels> {
    return (this.kept.labels ??= new Labels(await this.db.all<Label>(LABELS_QUERY)));
  }
  /** Every version of every session of the program. */
  async routines(): Promise<RoutineRow[]> {
    return (this.kept.routines ??= await this.db.all<RoutineRow>(ROUTINE_QUERY));
  }
  async reader(): Promise<Reader> {
    return (this.kept.reader ??= new Reader(await this.labels(), (await this.person()).language, await this.routines()));
  }
  async moments(where: string, ...args: Value[]): Promise<MomentRow[]> {
    return this.db.all<MomentRow>(`${MOMENT_QUERY} WHERE ${where}`, await this.today(), ...args);
  }

  // --- messages ------------------------------------------------------------

  /** Keeps the person's exact words. Sending the same `uid` twice stores them once. */
  async addMessage(input: MessageInput): Promise<{ id: number; state: Message["state"] }> {
    const m = parse(messageSchema, input);
    return this.write(async () => {
      const known = await this.db.get<{ id: number; state: Message["state"] }>("SELECT id, state FROM message WHERE uid = ?", m.uid);
      if (known) return known;
      const state = m.source === "scheduled" ? "nothing" : "pending";
      const id = await this.insert(
        "INSERT INTO message (uid, at, session, source, text, state, words) VALUES (?, ?, ?, ?, ?, ?, to_tsvector('simple', ?))",
        m.uid, m.at ?? this.now().toISOString(), m.session, m.source, m.text, state, indexable(m.text),
      );
      return { id, state };
    });
  }

  async pending(session?: string): Promise<Message[]> {
    return this.db.all<Message>(
      `SELECT id, at, session, source, text, state FROM message WHERE state = 'pending' ${session === undefined ? "" : "AND session = ?"} ORDER BY at, id`, ...(session === undefined ? [] : [session]),
    );
  }

  /** What an ended session left behind. Recent messages belong to a conversation that may still be handling them. */
  async leftover(): Promise<Message[]> {
    const limit = new Date(this.now().getTime() - 10 * 60_000).toISOString();
    return (await this.pending()).filter((m) => m.at < limit);
  }

  /** What a source gave and nobody looked at yet, the oldest first. */
  async unsorted(): Promise<Unsorted[]> {
    return this.db.all<Unsorted>("SELECT s.id AS moment, s.on_day AS day, w.text FROM seen w JOIN moments(?) s ON s.id = w.moment WHERE NOT w.sorted ORDER BY s.on_day, s.time NULLS FIRST, s.id", await this.today());
  }

  /** The local day the person last spoke, before the given instant if any. */
  async lastMessageDay(before = "9999"): Promise<string | undefined> {
    const row = await this.db.get<{ at: string | null }>("SELECT max(at) AS at FROM message WHERE source = 'person' AND at < ?", before);
    return row?.at ? localDay(new Date(row.at), (await this.person()).timezone) : undefined;
  }

  // --- measures ------------------------------------------------------------

  /** What gives each measure, of each thing. */
  private async uses(): Promise<Use[]> {
    return (this.kept.uses ??= await this.db.all<Use>(
      `SELECT v.measure, v.of, coalesce(m.type, r.type) AS type, bool_and(v.trust = 'guessed') AS guessed
       FROM value v LEFT JOIN moment m ON m.id = v.moment LEFT JOIN routine r ON r.id = v.routine
       WHERE num_nonnulls(v.moment, v.routine, v.day) > 0 GROUP BY 1, 2, 3 ORDER BY min(v.id)`,
    ));
  }
  /** What a figure counts as: of the thing it says, of its sport when that changes what it means, and of its muscle. */
  private refs(labels: Labels, { measure, of, type }: Pick<Use, "measure" | "of" | "type">): (number | null)[] {
    const row = labels.get(measure);
    const main = of ?? (row.card.apart ? type : null);
    const muscle = row.code === "exercise_sets" && of !== null ? labels.parents(labels.get(of), "muscle")[0]?.id : undefined;
    return [main, ...(muscle === undefined ? [] : [muscle])];
  }

  /** Every measure there is, once for each thing it is about. */
  async measures(): Promise<MeasureRow[]> {
    if (this.kept.measures) return this.kept.measures;
    const labels = await this.labels();
    const { language } = await this.person();
    const found = new Map<string, MeasureRow>();
    const used = new Set<number>();
    const put = (measure: number, of: number | null) => {
      const row = labels.get(measure);
      if (APART.includes(row.code ?? "") || found.has(measureId(measure, of))) return;
      used.add(measure);
      found.set(measureId(measure, of), measureRow(labels, row, of === null ? null : labels.get(of), language));
    };
    for (const use of await this.uses()) for (const of of this.refs(labels, use)) put(use.measure, of);
    for (const t of await this.db.all<{ measure: number; of: number | null; load: boolean }>("SELECT t.measure, t.of, l.code IS NOT DISTINCT FROM 'exercise_load' AND t.of IS NULL AS load FROM target t JOIN label l ON l.id = t.measure")) if (!t.load) put(t.measure, t.of);
    for (const m of labels.ofKind("measure")) if (!used.has(m.id)) put(m.id, null);
    return (this.kept.measures = [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.subject ?? "").localeCompare(b.subject ?? "")));
  }

  /** Those with something to show: a name only a watch gave says nothing to who does not trust it. */
  async followed(): Promise<MeasureRow[]> {
    const all = await this.measures();
    if ((await this.person()).watch_exercises) return all;
    const labels = await this.labels();
    const [guessed, sure] = [new Set<string>(), new Set<string>()];
    for (const use of await this.uses()) for (const of of this.refs(labels, use)) (use.guessed ? guessed : sure).add(measureId(use.measure, of));
    return all.filter((m) => !guessed.has(m.id) || sure.has(m.id));
  }

  /**
   * A measure by its name, or another it goes by.
   *
   * Args:
   *   of: what it is about, by its name, or `{ kind: name }` when it names things of several kinds.
   */
  async findMeasure(name: string, of?: string | Record<string, string>): Promise<MeasureRow> {
    const [labels, rows, said] = [await this.labels(), await this.measures(), normal(name)];
    const measure = labels.find("measure", name) ?? labels.coded("measure", codeOf("measure", name) ?? "");
    const named = rows.filter((m) => (measure ? refOf(m.id).measure === measure.id && normal(m.name) === measure.key : normal(m.name) === said));
    if (!named.length) {
      const words = new Set(said.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
      const close = rows.filter((m) => normal(`${m.name} ${m.aliases.join(" ")}`).split(/[^\p{L}\p{N}]+/u).some((w) => words.has(w)));
      throw new UserError(`Unknown measure: "${name}". ${close.length ? "Close" : "There are"}: ${listed((close.length ? close : rows).map((m) => m.name)) || "none"}.`);
    }
    const about = named.flatMap((m) => m.subject ?? []);
    if (of === undefined) {
      const found = named.find((m) => m.subject === null) ?? (named.length === 1 ? named[0] : undefined);
      if (!found) throw new UserError(`"${named[0]!.name}" is always of something: say which one in \`of\`. There are: ${listed(about)}.`);
      return found;
    }
    const [kind, thing] = typeof of === "string" ? [undefined, of] : (Object.entries(of)[0] ?? [undefined, ""]);
    const things = [...new Set(labels.all.map((l) => l.kind))].filter((k) => k !== "measure" && k !== "topic" && (kind === undefined || k === kind)).flatMap((k) => labels.find(k, thing) ?? []);
    const { language } = await this.person();
    const found: { kind: Kind; row: MeasureRow }[] = things.map((l) => { const id = measureId(refOf(named[0]!.id).measure, l.id); return { kind: l.kind, row: named.find((m) => m.id === id) ?? measureRow(labels, labels.get(refOf(id).measure), l, language) }; });
    await this.gather(found.map((x) => x.row.id), "0000-01-01");
    const noted: typeof found = [];
    for (const x of found) if ((await this.figures(x.row.id, "0000-01-01")).length) noted.push(x);
    if (noted.length > 1) throw new UserError(`"${thing}" names several things: say which one, with \`of\`: ${noted.map((x) => `{ "${x.kind}": "${x.row.subject}" }`).join(" or ")}.`);
    const one = noted[0] ?? found.find((x) => named.includes(x.row)) ?? found[0];
    if (!one) throw new UserError(`Nothing of theirs is called "${thing}".${about.length ? ` "${named[0]!.name}" is noted of: ${listed(about)}.` : ""}`);
    return one.row;
  }
  /** What one of something gives, such as a portion of a dish. */
  async worth(): Promise<Map<number, Pick<FigureRow, "measure" | "value" | "low" | "high">[]>> {
    return Map.groupBy(await this.db.all<{ of: number; measure: number; value: number; low: number | null; high: number | null }>("SELECT of, measure, value, low, high FROM value WHERE of IS NOT NULL AND num_nonnulls(moment, routine, day) = 0 ORDER BY id"), (v) => v.of);
  }

  // --- figures -------------------------------------------------------------

  /** Reads many measures at once, before `figures` is asked for each. */
  async gather(ids: string[], from: string): Promise<void> {
    const wanted = [...new Set(ids.map((id) => refOf(id).measure))];
    if (!wanted.length || (this.kept && this.read && this.read.from <= from && wanted.every((id) => this.read!.rows.has(id)))) return;
    const rows = Map.groupBy(await this.counted(wanted, from), (r) => r.measure);
    this.read = { from, rows: new Map(wanted.map((id) => [id, rows.get(id) ?? []])) };
  }
  private async counted(measures: number[], from: string): Promise<CountedRow[]> {
    return this.db.all<CountedRow>(
      `SELECT f.measure, f.of, f.part, f.type, f.moment, f.day, f.value, f.low, f.high, f.trust, f.trust = 'planned' AND (f.state = 'assumed' OR ${TOLD}) AS assumed
       FROM figures(?) f LEFT JOIN moment m ON m.id = f.moment
       WHERE f.measure IN (${measures.join(", ")}) AND f.day >= ? ORDER BY f.day, m.time NULLS FIRST, f.moment, f.id`, await this.today(), from,
    );
  }
  /** What carries each label, whatever its kind. */
  private async tagged(): Promise<Map<number, Set<number>>> {
    return (this.kept.tagged ??= new Map([...Map.groupBy(await this.db.all<{ label: number; moment: number }>("SELECT label, moment FROM tag WHERE moment IS NOT NULL"), (t) => t.label)].map(([id, all]) => [id, new Set(all.map((t) => t.moment))])));
  }

  /** What counts of a measure from a day on: of what it is about, or of the whole of what is of that type or carries that label. */
  async figures(id: string, from: string): Promise<Told[]> {
    const { measure, of } = refOf(id);
    const labels = await this.labels();
    const kept = (this.kept && this.read && this.read.from <= from ? this.read.rows.get(measure) : undefined) ?? (await this.counted([measure], from));
    const about = of === null ? null : labels.within(of);
    const tagged = about ? await this.tagged() : null;
    const whole = (r: CountedRow) => (r.type !== null && about!.has(r.type)) || (r.moment !== null && [...about!].some((x) => tagged!.get(x)?.has(r.moment!)));
    const apart = labels.get(measure).card.apart === true;
    return kept
      .filter((r) => r.day >= from && (about ? (r.of === null ? whole(r) : about.has(r.of)) : r.of === null && !apart))
      .map(({ measure: _, of: __, type, trust, ...r }) => ({ ...r, type: type === null ? null : labels.get(type).name, estimated: trust === "estimated" || trust === "guessed", guessed: trust === "guessed", planned: trust === "planned" }));
  }

  /** The last one given, never a planned one. */
  async latestValue(id: string): Promise<Told | undefined> {
    return (await this.figures(id, "0000-01-01")).findLast((r) => !r.planned);
  }

  /** One value for each day, from the latest. */
  async dailyMeans(id: string): Promise<{ day: string; value: number }[]> {
    const days = Map.groupBy((await this.figures(id, "0000-01-01")).filter((r) => !r.planned), (r) => r.day);
    return [...days].map(([day, all]) => ({ day, value: all.reduce((sum, r) => sum + r.value, 0) / all.length })).toReversed();
  }

  /** The only type of activity that gives a measure, when there is one. */
  async homes(): Promise<Map<string, string>> {
    const labels = await this.labels();
    const found = new Map<string, Set<number>>();
    for (const use of await this.uses())
      if (use.type !== null) for (const of of this.refs(labels, use)) found.set(measureId(use.measure, of), (found.get(measureId(use.measure, of)) ?? new Set()).add(use.type));
    return new Map([...found].flatMap(([id, types]) => (types.size === 1 ? [[id, labels.get([...types][0]!).name] as const] : [])));
  }

  // --- the program ---------------------------------------------------------

  /** The sessions agreed as they are today, in their order. */
  async agreedSessions(): Promise<AgreedSession[]> {
    const [today, reader] = [await this.today(), await this.reader()];
    return (await this.routines()).filter((r) => r.from_day <= today && (r.to_day === null || r.to_day >= today)).map((r) => reader.session(r));
  }

  async sessionOf(r: RoutineRow): Promise<AgreedSession> {
    return (await this.reader()).session(r);
  }

  /** What a session of the program held, from its latest version. */
  async versionsOf(title: string): Promise<{ from: string; session: AgreedSession }[]> {
    const [today, reader, all] = [await this.today(), await this.reader(), await this.routines()];
    const found: { from: string; session: AgreedSession }[] = [];
    for (let r = all.find((x) => x.from_day <= today && (x.to_day === null || x.to_day >= today) && normal(x.title) === normal(title)); r; r = all.find((x) => x.id === r!.was)) found.push({ from: r.from_day, session: reader.session(r) });
    return found;
  }

  /** What was to be done that day, or everything the program holds when nothing says which session it was. */
  async exercisesFor(plannedId: number | null): Promise<Exercise[]> {
    if (plannedId !== null) return (await this.plannedById([plannedId]))[0]?.exercises ?? [];
    return (await this.agreedSessions()).flatMap((s) => s.exercises ?? []);
  }

  // --- moments -------------------------------------------------------------

  private async toPlanned(rows: MomentRow[]): Promise<Planned[]> {
    if (!rows.length) return [];
    const [reader, today, events] = [await this.reader(), await this.today(), await this.events()];
    const options = Map.groupBy(rows.filter((m) => m.one_of !== null), (m) => m.one_of);
    return rows.filter((m) => m.one_of === null).map((m) => reader.planned(m, (options.get(m.id) ?? []).toSorted((a, b) => a.id - b.id), today, pausing(events, { start: m.start_day, end: m.end_day ?? m.start_day })));
  }

  async plannedById(ids: number[]): Promise<Planned[]> {
    return ids.length ? this.toPlanned(await this.moments(`m.planned AND coalesce(m.one_of, m.id) IN (${ids.map(() => "?").join(", ")})`, ...ids)) : [];
  }

  async planned(from: string, to: string): Promise<Planned[]> {
    return this.toPlanned(await this.moments(
      `coalesce(m.one_of, m.id) IN (SELECT h.id FROM moment h JOIN label t ON t.id = h.type WHERE h.planned AND h.one_of IS NULL AND t.kind <> 'event' AND h.start_day <= ? AND coalesce(h.end_day, h.start_day) >= ?)
       ORDER BY coalesce(m.end_day, m.start_day), m.time NULLS FIRST, m.id`, to, from,
    ));
  }

  async entriesById(ids: number[]): Promise<Entry[]> {
    const reader = await this.reader();
    return ids.length ? (await this.moments(`${DONE} AND m.id IN (${ids.map(() => "?").join(", ")})`, ...ids)).map((m) => reader.entry(m)) : [];
  }

  /** What was told or seen, latest first. */
  async entries(from: string, to: string, type?: string, limit = 500): Promise<Entry[]> {
    const reader = await this.reader();
    const found = type === undefined ? undefined : (await this.labels()).all.filter((l) => ["activity", "meal", "log"].includes(l.kind) && l.key === normal(type)).map((l) => l.id);
    return (await this.moments(
      `${DONE} AND s.on_day <= ? AND greatest(s.on_day, CASE WHEN NOT m.planned THEN m.end_day END) >= ? ${found ? `AND m.type IN (${[0, ...found].join(", ")})` : ""}
       ORDER BY s.on_day DESC, m.time DESC NULLS LAST, m.id DESC LIMIT ?`, to, from, limit,
    )).map((m) => reader.entry(m));
  }

  /** What life brings, the oldest first. Few enough to be read at once. */
  async events(): Promise<LifeEvent[]> {
    if (this.kept.events) return this.kept.events;
    const reader = await this.reader();
    return (this.kept.events = (await this.moments("s.kind = 'event' AND s.code IS DISTINCT FROM 'phase' ORDER BY m.start_day, m.id")).map((m) => reader.event(m)));
  }

  /** With the figures its type shows first. */
  async withCards(entries: Entry[]): Promise<Carded[]> {
    const layouts = await this.layouts();
    return entries.map((e) => ({ ...e, card: card(e.measures, layouts.get(normal(e.type))) }));
  }

  /** The days something was done, or planned and not denied. */
  async activeDays(from: string, to: string): Promise<string[]> {
    return (await this.db.all<{ day: string }>(`SELECT DISTINCT s.on_day AS day FROM ${MOMENTS} WHERE ${DID} AND s.state IN ('done', 'assumed') AND s.on_day BETWEEN ? AND ? ORDER BY 1`, await this.today(), from, to)).map((r) => r.day);
  }

  /** What was told or seen of it, the most frequent first. */
  async activityTypes(): Promise<{ type: string; count: number }[]> {
    return this.db.all(`SELECT ${TYPE} AS type, count(*)::int AS count FROM ${MOMENTS} WHERE ${DID} AND s.state = 'done' AND ${TOLD} GROUP BY 1 ORDER BY count DESC, type`, await this.today());
  }

  /** What was done beside the plan. */
  async unplanned(from: string): Promise<{ day: string; type: string }[]> {
    return this.db.all(`SELECT s.on_day AS day, ${TYPE} AS type FROM ${MOMENTS} WHERE ${DID} AND s.state = 'done' AND NOT m.planned AND s.on_day >= ?`, await this.today(), from);
  }

  /** How many, and how many a week since the first one of the period. */
  async totals(from: string, type?: string): Promise<{ sessions: number; per_week: number }> {
    const today = await this.today();
    const { sessions, first } = (await this.db.get<{ sessions: number; first: string | null }>(
      `SELECT count(*) FILTER (WHERE s.on_day >= ? ${type === undefined ? "" : "AND l.name = ?"})::int AS sessions, min(s.on_day) AS first FROM ${MOMENTS} WHERE ${DID} AND s.state = 'done' AND ${TOLD}`,
      from, ...(type === undefined ? [] : [type]), today,
    ))!;
    const since = first && first > from ? first : from;
    return { sessions, per_week: Math.round((sessions / Math.max(1, (diffDays(since, today) + 1) / 7)) * 10) / 10 };
  }

  // --- what a watch gives of a day ------------------------------------------

  /** Latest first. They stay out of the journal. */
  async watchDays(from: string, to: string): Promise<WatchedDay[]> {
    const reader = await this.reader();
    const rows = await this.db.all<FigureRow & { day: string; source: string }>(
      `SELECT v.id, v.measure, v.of, v.part, v.value, v.low, v.high, v.trust, v.day, v.source FROM value v
       WHERE v.moment IS NULL AND v.routine IS NULL AND v.source IS NOT NULL AND ${believed("v")} AND ${WORN} AND v.day BETWEEN ? AND ? ORDER BY v.day DESC, v.id`, from, to,
    );
    const texts = (await this.person()).watch === "always" && rows.length
      ? new Map((await this.db.all<{ uid: string; text: string }>("SELECT uid, text FROM seen WHERE text <> '' AND uid IN (SELECT source FROM value WHERE moment IS NULL AND routine IS NULL AND day BETWEEN ? AND ?)", from, to)).map((s) => [s.uid, s.text])) : new Map<string, string>();
    return [...Map.groupBy(rows, (r) => r.day)].map(([day, all]) => ({ day, text: [...new Set(all.map((r) => r.source))].flatMap((uid) => texts.get(uid) ?? []).join(" "), measures: reader.named(all, null) }));
  }

  /** The latest of yesterday and today. */
  async watchToday(): Promise<WatchToday | null> {
    const today = await this.today();
    return (await this.watchFigures(addDays(today, -1), today)).at(-1) ?? null;
  }

  /** What the watch says of each day, next to what was usual over the four weeks before. */
  async watchFigures(from: string, to: string): Promise<WatchToday[]> {
    const keys = new Map((await this.measures()).map((m) => [m.id, watchKey(m)]));
    const days = (await this.watchDays(addDays(from, -28), to)).map((d) => {
      const night = d.measures.some((v) => NIGHT.includes(keys.get(v.measure_id) ?? null));
      return { ...d, unreliable: (id: string) => !night && keys.get(id) === "resting_heart_rate" };
    });
    return days
      .filter((d) => d.day >= from)
      .map(({ day, text, measures, unreliable }) => {
        const before = days.filter((d) => d.day < day && d.day >= addDays(day, -28));
        const usual = (id: string) => {
          const known = before.filter((d) => !d.unreliable(id)).flatMap((d) => d.measures.filter((v) => v.measure_id === id).map((v) => v.value));
          return known.length >= 7 ? known.reduce((sum, v) => sum + v, 0) / known.length : null;
        };
        return { day, text, values: measures.map(({ measure_id: id, name, subject, unit, value }) => ({ key: keys.get(id) ?? null, name, subject, unit, value, usual: usual(id), unreliable: unreliable(id) })) };
      })
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  /** A resting heart rate is only right after a night with the watch on. */
  async mostlyUnreliable(m: MeasureRow, from: string): Promise<boolean> {
    if (watchKey(m) !== "resting_heart_rate") return false;
    const nights = (await this.measures()).filter((x) => NIGHT.includes(watchKey(x))).map((x) => refOf(x.id).measure);
    const row = await this.db.get<{ days: number; nights: number }>(
      `SELECT count(DISTINCT v.day)::int AS days, count(DISTINCT v.day) FILTER (WHERE EXISTS (SELECT 1 FROM value n WHERE n.day = v.day AND n.moment IS NULL AND n.source IS NOT NULL AND n.measure IN (${[0, ...nights].join(", ")})))::int AS nights
       FROM value v WHERE v.measure = ? AND v.moment IS NULL AND v.source IS NOT NULL AND v.day >= ?`, refOf(m.id).measure, from,
    );
    return row!.nights * 2 < row!.days;
  }

  // --- notes ---------------------------------------------------------------

  async notes(): Promise<NoteRow[]> {
    return (this.kept.notes ??= await this.db.all<NoteRow>(NOTE_QUERY));
  }
  /** Those on a subject the application knows, the oldest first. */
  async notesOn(code: string): Promise<NoteRow[]> {
    return (await this.notes()).filter((n) => n.code === code);
  }

  /** The texts: those of a subject the application knows, and the long ones or those always in view on any other. */
  async documents(filter: { activeOnly?: boolean } = {}): Promise<Doc[]> {
    return (await this.notes()).filter((n) => isText(n) && !(filter.activeOnly && n.ended)).map(asDocument).sort((a, b) => a.kind.localeCompare(b.kind) || a.id - b.id);
  }
  async document(id: number): Promise<Doc> {
    const found = (await this.documents()).find((d) => d.id === id);
    if (!found) throw new UserError(`Document ${id} does not exist.`, 404);
    return found;
  }

  /** What is true, in a few words. */
  async traits(): Promise<Trait[]> {
    const labels = await this.labels();
    return (await this.notes())
      .filter((n) => !n.ended && !isText(n) && !ofTheApplication(n))
      .map((n) => ({ id: n.id, topic: n.code === "other" ? "" : n.topic, name: n.title, value: n.text, about: whereOf(n.tags.map((id) => labels.get(id).area)), author: n.author ?? "coach", at: n.at ?? "" }));
  }

  /** How much of what they ate that day was told. */
  async coverage(from: string, to: string): Promise<Map<string, "complete" | "partial">> {
    const rows = (this.kept.coverage ??= await this.db.all<{ day: string; value: number }>("SELECT v.day, v.value FROM value v JOIN label l ON l.id = v.measure WHERE l.kind = 'measure' AND l.code = 'told' AND v.moment IS NULL AND v.day IS NOT NULL ORDER BY v.id"));
    return new Map(rows.filter((r) => r.day >= from && r.day <= to).map((r) => [r.day, r.value >= 100 ? "complete" : "partial"]));
  }

  async targets(): Promise<Target[]> {
    const measures = new Map((await this.measures()).map((m) => [m.id, m]));
    const rows = await this.db.all<{ measure: number; of: number | null; low: number | null; high: number | null; per: Target["per"]; by: string | null; start_day: string }>(
      'SELECT measure, of, low, high, per, by_day AS "by", start_day FROM target WHERE num_nonnulls(low, high) > 0 ORDER BY start_day, id',
    );
    const found = new Map<string, Target>();
    for (const { measure, of, low, high, ...row } of rows) {
      const m = measures.get(measureId(measure, of));
      if (m && !found.has(`${m.id} ${row.per}`)) found.set(`${m.id} ${row.per}`, { ...row, measure: m, value: (low ?? high)!, max: low !== null && high !== null && high !== low ? high : null });
    }
    return [...found.values()];
  }

  /** By type of activity. Null when the plain one is right. */
  async layouts(): Promise<Map<string, LayoutSpec | null>> {
    return new Map((await this.labels()).all.flatMap((l) => (l.kind !== "measure" && l.card.layout !== undefined ? [[l.key, l.card.layout] as const] : [])).sort(([a], [b]) => a.localeCompare(b)));
  }

  /** The types still shown the plain way, the most frequent first, with the measures there are to choose from. */
  async typesToLearn(): Promise<{ type: string; count: number; measures: string[] }[]> {
    const labels = await this.labels();
    const { measures } = LANGUAGES[(await this.person()).language].watch;
    const rows = await this.db.all<{ type: number; count: number; measures: number[] | null }>(
      `SELECT m.type, count(DISTINCT m.id)::int AS count, array_agg(DISTINCT v.measure) FILTER (WHERE v.id IS NOT NULL) AS measures
       FROM moments(?) s JOIN moment m ON m.id = s.id LEFT JOIN value v ON v.moment = m.id AND v.trust <> 'planned' AND ${believed("v")}
       WHERE ${DONE} GROUP BY m.type ORDER BY count DESC`, await this.today(),
    );
    const named = (id: number) => { const { name, unit, code } = labels.get(id); return [`${name}${unit ? ` (${unit})` : ""}`, ...(code === "exercise_sets" ? [measures.muscle_sets] : [])]; };
    return rows.flatMap(({ type, count, measures: all }) => {
      const [{ kind, code, name, card }, ids] = [labels.get(type), (all ?? []).filter((id) => !APART.includes(labels.get(id).code ?? ""))];
      return ids.length && kind === "activity" && card.layout === undefined ? [{ type: code === "other" ? "" : name, count, measures: ids.flatMap(named).sort() }] : [];
    }).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  }

  // --- the words behind it --------------------------------------------------

  /** What a watch wrote of a moment, read like the words about it. */
  async seenIn(moment: number): Promise<{ id: string; at: string; source: string; text: string }[]> {
    return this.db.all("SELECT uid AS id, '' AS at, 'watch' AS source, text FROM seen WHERE moment = ? AND text <> '' ORDER BY uid", moment);
  }
  /** What the person said when it was written. */
  async linkedMessages(kind: "moment" | "note", id: number): Promise<Pick<Message, "id" | "at" | "source" | "text">[]> {
    return this.db.all("SELECT DISTINCT m.id, m.at, m.source, m.text FROM change c JOIN message m ON c.save = ANY(m.saves) WHERE c.kind = ? AND c.ref = ? ORDER BY m.at, m.id", kind, id);
  }

  /** `told`: only what happened. */
  async search(input: SearchInput, told = false): Promise<SearchHit[]> {
    const q = parse(searchSchema, input);
    const where: string[] = [];
    const args: Value[] = [];
    if (q.from) (where.push("day >= ?"), args.push(q.from));
    if (q.to) (where.push("day <= ?"), args.push(q.to));
    if (q.kind) (where.push("kind = ?"), args.push(q.kind));
    if (q.type) (where.push("(lower(type) = lower(?) OR code = lower(?))"), args.push(q.type, q.type));
    if (told) where.push("told");
    const [today, { timezone }] = [await this.today(), await this.person()];
    const run = (match?: string) => {
      const all = [...where, ...(match ? ["words @@ to_tsquery('simple', ?)"] : [])];
      return this.db.all<SearchHit>(
        `SELECT kind, id, day, type, state, text FROM (
           SELECT 'message' AS kind, id, to_char(at::timestamptz AT TIME ZONE ?, 'YYYY-MM-DD') COLLATE "C" AS day, '' AS type, NULL AS code, NULL AS state, text, words, false AS told FROM message WHERE source = 'person'
           UNION ALL
           SELECT 'moment', m.id, CASE WHEN s.kind = 'event' THEN m.start_day ELSE s.on_day END, ${TYPE}, l.code, CASE WHEN s.kind <> 'event' THEN s.state END, concat_ws(E'\\n', s.name, nullif(m.why, ''), m.aim, m.how, nullif(m.text, '')), m.words, ${DONE} FROM ${MOMENTS} WHERE m.one_of IS NULL
           UNION ALL
           SELECT 'note', n.id, left(coalesce(w.at, ''), 10), t.name, t.code, NULL, concat_ws(E'\\n', n.title, n.text), n.words, false FROM note n JOIN label t ON t.id = n.topic
             LEFT JOIN LATERAL (SELECT max(w.at) AS at FROM change c JOIN save w ON w.id = c.save WHERE c.kind = 'note' AND c.ref = n.id) w ON true
         ) AS found ${all.length ? `WHERE ${all.join(" AND ")}` : ""} ORDER BY day DESC, id DESC LIMIT ?`,
        timezone, today, ...args, ...(match ? [match] : []), q.limit,
      );
    };
    const terms = indexable(q.query ?? "").split(" ").filter(Boolean).map((w) => `'${w}':*`);
    if (!terms.length) return q.query?.trim() ? [] : run();
    const strict = await run(terms.join(" & "));
    return strict.length || terms.length === 1 ? strict : run(terms.join(" | "));
  }

  /** What happened, latest first, with its figures, and the types there are to choose from. */
  async journal(input: SearchInput): Promise<Journal> {
    const place = new Map((await this.search({ ...input, kind: "moment" }, true)).map((h, i) => [h.id, i]));
    const entries = (await this.entriesById([...place.keys()])).sort((a, b) => b.day.localeCompare(a.day) || (b.time ?? "").localeCompare(a.time ?? "") || place.get(a.id)! - place.get(b.id)!);
    const types = await this.db.all<Journal["types"][number]>(`SELECT ${TYPE} AS type, count(*)::int AS count FROM ${MOMENTS} WHERE ${DONE} GROUP BY 1 ORDER BY count DESC, type`, await this.today());
    return { entries: await this.withCards(entries), types };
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

  async photos(): Promise<Photo[]> {
    return this.db.all(`${PHOTO_QUERY} ORDER BY day DESC, id DESC`);
  }

  async addPhoto(bytes: Uint8Array, day?: string, caption = ""): Promise<Photo> {
    const image = cleanImage(bytes);
    if (!image) throw new UserError("This format is not supported. Use a JPEG, PNG or WebP photo.", 415, "photo_format");
    const id = await this.insert("INSERT INTO photo (mime, day, caption, created_at, bytes) VALUES (?, ?, ?, ?, ?)", image.mime, day ?? (await this.today()), caption, this.now().toISOString(), image.bytes);
    return (await this.db.get<Photo>(`${PHOTO_QUERY} WHERE id = ?`, id))!;
  }

  async readPhoto(id: number): Promise<{ mime: string; bytes: Uint8Array }> {
    await this.mustExist("photo", id, "Photo");
    return (await this.db.get<{ mime: string; bytes: Uint8Array }>("SELECT mime, bytes FROM photo WHERE id = ?", id))!;
  }
}

/** What the application writes for itself, shown in a place of its own. */
const ofTheApplication = ({ code }: NoteRow): boolean => code !== null && code !== "other" && code in LANGUAGES.en.labels;
const isText = (n: NoteRow): boolean => WRITTEN.includes(n.code ?? "") || (!ofTheApplication(n) && (n.recall === "always" || n.text.length > A_FACT));

const asDocument = (n: NoteRow): Doc => ({
  id: n.id, kind: n.code ?? n.topic, title: n.title, load: n.recall, active: n.ended === null, from: n.from_day, to: n.to_day, review_on: n.back_on, to_rewrite: n.to_check, body: n.text,
  author: n.author ?? "coach", version: n.version ?? 0, updated_at: n.at ?? "",
});

/** What puts a session on hold: something in life that covers it whole. */
export const pausing = (events: LifeEvent[], { start, end }: { start: string; end: string }) =>
  events.find((e) => e.effect === "pause" && e.start <= start && (e.end === null || e.end >= end));
