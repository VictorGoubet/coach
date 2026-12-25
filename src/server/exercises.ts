import { LANGUAGES, LANGUAGE_CODES, type WatchKey } from "../languages/index.ts";
import { type Correction, type Exercise, type Reduction, UserError } from "./schemas.ts";
import { type MeasureRow, type NamedValue, type Store, normal, watchKey } from "./store.ts";

/** What there is to say of an exercise, and of the muscle it works. */
export const FIGURES = {
  sets: { key: "exercise_sets", unit: "", daily: "sum" },
  reps: { key: "exercise_reps", unit: "", daily: "sum" },
  load: { key: "exercise_load", unit: "kg", daily: "max" },
  muscle: { key: "muscle_sets", unit: "", daily: "sum" },
} as const satisfies Record<string, { key: WatchKey; unit: string; daily: Reduction }>;
export type ExerciseFigure = keyof typeof FIGURES;
const TOLD = ["sets", "reps", "load"] as const;

/** The word sources use for a name written in any language. */
const kindOf = (name: string) =>
  LANGUAGE_CODES.flatMap((l) => Object.entries(LANGUAGES[l].watch.subjects)).find(([kind, said]) => normal(said) === normal(name) || normal(kind.replaceAll("_", " ")) === normal(name))?.[0] ?? name;
const same = (a: string, b: string) => normal(a) === normal(b) || kindOf(a) === kindOf(b);

interface Row {
  id: number;
  value: number;
  measure: MeasureRow;
}

/** The person says what an exercise really was: its figures move, and so do the sets of the muscles. */
export async function correctExercises(store: Store, corrections: Correction[], written: number[]): Promise<void> {
  for (const c of corrections) {
    if (c.entry_id === undefined && !written.length) throw new UserError("Exercises: give the entry_id, or write the entry in the same save.");
    const entries = c.entry_id === undefined ? written : [c.entry_id];
    let found = 0;
    const known = new Set<string>();
    for (const entry of entries) {
      const row = await store.db.get<{ replaced_by: number | null }>("SELECT replaced_by FROM entry WHERE id = ? AND person_id = ?", entry, store.personId);
      if (!row) throw new UserError(`Entry ${entry} does not exist.`, 404);
      if (row.replaced_by) throw new UserError(`Entry ${entry} was already replaced by ${row.replaced_by}. Correct that one.`);
      const names = await exercisesOf(store, entry);
      names.forEach((n) => known.add(n));
      const was = c.was === undefined ? undefined : names.find((n) => same(n, c.was!));
      if (c.was !== undefined && was === undefined) continue;
      if (c.was === undefined && typeof c.is === "string" && entries.length > 1) throw new UserError("Exercises: several entries in this save, so say which one with entry_id.");
      found++;
      await correct(store, entry, c, was ?? (typeof c.is === "string" ? names.find((n) => same(n, c.is as string)) : undefined));
      await store.db.all(`UPDATE entry SET data = data || '{"checked": true}'::jsonb WHERE id = ?`, entry);
    }
    if (!found) throw new UserError(`No exercise is called "${c.was}" there. There are: ${[...known].join(", ") || "none"}.`);
  }
}

async function rowsOf(store: Store, entry: number): Promise<Row[]> {
  const measures = new Map((await store.measures()).map((m) => [m.id, m]));
  const rows = await store.db.all<{ id: number; measure_id: number; value: number }>("SELECT id, measure_id, value FROM measure_value WHERE entry_id = ? ORDER BY id", entry);
  return rows.map((r) => ({ id: r.id, value: r.value, measure: measures.get(r.measure_id)! }));
}
const about = (rows: Row[], figure: ExerciseFigure, subject?: string) =>
  rows.filter((r) => watchKey(r.measure) === FIGURES[figure].key && (subject === undefined || r.measure.subject === subject));
const exercisesOf = async (store: Store, entry: number) => {
  const rows = await rowsOf(store, entry);
  return [...new Set(TOLD.flatMap((f) => about(rows, f)).flatMap((r) => r.measure.subject ?? []))];
};

async function correct(store: Store, entry: number, c: Correction, was: string | undefined): Promise<void> {
  const { db } = store;
  const before = await rowsOf(store, entry);
  const add = async (figure: ExerciseFigure, subject: string, value: number, part?: string) => {
    const measure = await store.watchMeasure({ ...FIGURES[figure], subject, value, ...(part === undefined ? {} : { part }) });
    await db.all("INSERT INTO measure_value (measure_id, entry_id, value, guessed) VALUES (?, ?, ?, false)", measure, entry, value);
  };
  const shift = async (part: string | null | undefined, sets: number) => {
    if (!part || !sets) return;
    const own = about(await rowsOf(store, entry), "muscle").find((r) => kindOf(r.measure.subject ?? "") === part);
    if (!own) return void (sets > 0 && (await add("muscle", part, sets)));
    if (own.value + sets > 0) await db.all("UPDATE measure_value SET value = ? WHERE id = ?", own.value + sets, own.id);
    else await db.all("DELETE FROM measure_value WHERE id = ?", own.id);
  };

  if (c.was === undefined && c.is === undefined) {
    const all = (Object.keys(FIGURES) as ExerciseFigure[]).flatMap((f) => about(before, f));
    for (const r of all) await db.all("UPDATE measure_value SET guessed = false WHERE id = ?", r.id);
    return;
  }

  const old = Object.fromEntries(TOLD.map((f) => [f, was === undefined ? undefined : about(before, f, was)[0]])) as Record<(typeof TOLD)[number], Row | undefined>;
  for (const f of TOLD) if (old[f]) await db.all("DELETE FROM measure_value WHERE id = ?", old[f].id);
  await shift(old.sets?.measure.part, -(old.sets?.value ?? 0));
  if (c.is !== null) {
    const name = c.is ?? was!;
    const figures = { sets: c.sets ?? old.sets?.value, reps: c.reps ?? old.reps?.value, load: c.load ?? old.load?.value };
    if (!figures.sets && !figures.reps && !figures.load) throw new UserError(`Exercises: say how many sets of "${name}" there were.`);
    // The same exercise can already be there under its right name: both make one.
    const rest = await rowsOf(store, entry);
    const twin = [...new Set(TOLD.flatMap((f) => about(rest, f)).flatMap((r) => r.measure.subject ?? []))].find((n) => same(n, name));
    const part = await muscleOf(store, name, c.muscle);
    for (const f of TOLD) {
      const other = twin === undefined ? undefined : about(rest, f, twin)[0];
      if (figures[f] === undefined) continue;
      if (other) await db.all("DELETE FROM measure_value WHERE id = ?", other.id);
      const value = f === "load" ? Math.max(figures[f], other?.value ?? 0) : figures[f] + (other?.value ?? 0);
      await add(f, kindOf(twin ?? name), value, f === "sets" ? part : undefined);
    }
    await shift(part, figures.sets ?? 0);
  }
  const left = await db.all("SELECT 1 FROM measure_value WHERE entry_id = ? AND guessed AND measure_id IN (SELECT id FROM measure WHERE part IS NOT NULL) LIMIT 1", entry);
  if (!left.length) for (const r of about(await rowsOf(store, entry), "muscle")) await db.all("UPDATE measure_value SET guessed = false WHERE id = ?", r.id);
}

/** Known from the watch or from an earlier answer. Otherwise the coach says it once. */
async function muscleOf(store: Store, exercise: string, said: string | null | undefined): Promise<string> {
  if (said === null) return "";
  const muscle = said === undefined ? undefined : kindOf(said);
  if (muscle?.startsWith("muscle_")) return muscle;
  const known = (await store.measures()).find((m) => watchKey(m) === FIGURES.sets.key && m.subject !== null && same(m.subject, exercise))?.part;
  if (said === undefined && known !== null && known !== undefined) return known;
  const { subjects } = LANGUAGES[(await store.person()).language].watch;
  const muscles = Object.keys(subjects).filter((k) => k.startsWith("muscle_")).map((k) => subjects[k]);
  throw new UserError(`Exercises: say in "muscle" what "${exercise}" works most, among: ${muscles.join(", ")}. Null when it is the whole body.`);
}

/** What was planned of one exercise, next to what was done of it or of an alternative. */
export interface Compared {
  planned: Exercise;
  done: { name: string; sets: number | null; reps: number | null; load: number | null; guessed: boolean } | null;
}

const words = (name: string) => normal(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** "Bench press" also names "bench press with a bar". */
const near = (a: string, b: string) => {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length) as [string[], string[]];
  return short.length > 0 && short.every((w) => long.includes(w));
};

/** Works with what the watch counted and with what the coach noted set by set. */
export async function compare(store: Store, planned: Exercise[], measures: NamedValue[]): Promise<Compared[]> {
  const keys = new Map((await store.measures()).map((m) => [m.id, watchKey(m)]));
  const bySubject = Map.groupBy(measures.filter((m) => m.subject !== null && keys.get(m.measure_id) !== FIGURES.muscle.key), (m) => m.subject!);
  const left = new Set(bySubject.keys());
  const pick = (test: (a: string, b: string) => boolean) => (e: Exercise) => [...left].find((s) => [e.name, ...(e.or ?? [])].some((n) => test(n, s)));
  const found = new Map<Exercise, string>();
  for (const search of [pick(same), pick(near)])
    for (const e of planned) {
      const subject = found.has(e) ? undefined : search(e);
      if (subject !== undefined) found.set(e, subject), left.delete(subject);
    }
  return planned.map((e) => {
    const name = found.get(e);
    if (name === undefined) return { planned: e, done: null };
    const own = bySubject.get(name)!;
    const values = (...wanted: WatchKey[]) => own.filter((m) => wanted.includes(keys.get(m.measure_id)!)).map((m) => m.value);
    const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
    const [counted] = values("exercise_sets", "sets");
    const groups = new Set(own.flatMap((m) => m.group ?? [])).size;
    const sets = counted ?? (groups || null);
    const [total] = values("exercise_reps");
    const each = values("repetitions");
    const loads = own.filter((m) => m.unit === "kg").map((m) => m.value);
    return {
      planned: e,
      done: {
        name, sets, guessed: own.some((m) => m.guessed), load: loads.length ? Math.max(...loads) : null,
        reps: total !== undefined && sets ? Math.round(total / sets) : each.length ? Math.round(sum(each) / each.length) : null,
      },
    };
  });
}

const span = (value: number | [number, number] | undefined) => (typeof value === "object" ? value.join("-") : value);

/** One line for the coach. */
export function describeExercise(e: Exercise): string {
  const amount = [span(e.sets) !== undefined && `${span(e.sets)} sets`, span(e.reps) !== undefined && `${span(e.reps)} ${e.unit ?? "reps"}`].filter(Boolean).join(" of ");
  return `- ${[e.name, ...(e.or ?? [])].join(" or ")}: ${[amount, span(e.load) !== undefined && `${span(e.load)} kg`, e.effort, e.note].filter(Boolean).join(", ") || "as it comes"}`;
}
