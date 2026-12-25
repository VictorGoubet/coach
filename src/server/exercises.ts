import { LANGUAGES } from "../languages/index.ts";
import { type Card, cards, cardOf, muscleKey } from "./cards.ts";
import { type Did, type ExerciseFigure, FIGURES, type Option, didOf, kindOf, near, optionsOf, same } from "./names.ts";
import { type Correction, type Exercise, UserError } from "./schemas.ts";
import type { MeasureRow, NamedValue } from "./model.ts";
import { type Store, BELIEVED } from "./store.ts";
import { watchKey } from "./vocabulary.ts";
import { watchMeasure } from "./watch.ts";

const TOLD = ["sets", "reps", "load"] as const;

interface Row {
  id: number;
  value: number;
  measure: MeasureRow;
}

/** The person says what an exercise really was: its figures move, and so do the sets of the muscles. */
export async function correctExercises(store: Store, corrections: Correction[], written: number[]): Promise<void> {
  const sheets = corrections.length ? await cards(store) : [];
  for (const given of corrections) {
    // Their own name for it comes first.
    const c = typeof given.is === "string" ? { ...given, is: cardOf(sheets, given.is)?.name ?? given.is } : given;
    if (c.entry_id === undefined && !written.length) throw new UserError("Exercises: give the entry_id, or write the entry in the same save.");
    const entries = c.entry_id === undefined ? written : [c.entry_id];
    let found = 0;
    const known = new Set<string>();
    for (const entry of entries) {
      const row = await store.db.get<{ replaced_by: number | null }>("SELECT replaced_by FROM entry WHERE id = ? AND person_id = ?", entry, store.personId);
      if (!row) throw new UserError(`Entry ${entry} does not exist.`, 404);
      if (row.replaced_by) throw new UserError(`Entry ${entry} was already replaced by ${row.replaced_by}. Correct that one.`);
      const { gear, ...figures } = c;
      const onlyGear = gear !== undefined && Object.keys(figures).every((k) => k === "entry_id" || k === "was");
      const names = await exercisesOf(store, entry, onlyGear);
      names.forEach((n) => known.add(n));
      const was = c.was === undefined ? undefined : names.find((n) => same(n, c.was!));
      if (c.was !== undefined && was === undefined) continue;
      if (c.was === undefined && typeof c.is === "string" && entries.length > 1) throw new UserError("Exercises: several entries in this save, so say which one with entry_id.");
      found++;
      if (gear !== undefined) await store.db.all("UPDATE entry SET data = data || jsonb_build_object('gear', coalesce(data->'gear', '{}'::jsonb) || ?::jsonb) WHERE id = ?", JSON.stringify({ [typeof c.is === "string" ? c.is : (was ?? c.was)!]: gear }), entry);
      if (onlyGear) continue;
      await correct(store, entry, c, sheets, was ?? (typeof c.is === "string" ? names.find((n) => same(n, c.is as string)) : undefined));
      await store.db.all(`UPDATE entry SET data = data || '{"checked": true}'::jsonb WHERE id = ?`, entry);
    }
    if (!found) throw new UserError(`No exercise is called "${c.was}" there. There are: ${[...known].join(", ") || "none"}.`);
  }
}

async function rowsOf(store: Store, entry: number): Promise<Row[]> {
  const measures = new Map((await store.measures()).map((m) => [m.id, m]));
  const rows = await store.db.all<{ id: number; measure_id: number; value: number }>(`SELECT v.id, v.measure_id, v.value FROM measure_value v WHERE v.entry_id = ? AND ${BELIEVED} ORDER BY v.id`, entry);
  return rows.map((r) => ({ id: r.id, value: r.value, measure: measures.get(r.measure_id)! }));
}
const about = (rows: Row[], figure: ExerciseFigure, subject?: string) =>
  rows.filter((r) => watchKey(r.measure) === FIGURES[figure].key && (subject === undefined || r.measure.subject === subject));
const exercisesOf = async (store: Store, entry: number, noted = false) => {
  const rows = await rowsOf(store, entry);
  if (noted) return [...new Set(rows.filter((r) => watchKey(r.measure) !== FIGURES.muscle.key).flatMap((r) => r.measure.subject ?? []))];
  return [...new Set(TOLD.flatMap((f) => about(rows, f)).flatMap((r) => r.measure.subject ?? []))];
};

const adder = (store: Store, entry: number) => async (figure: ExerciseFigure, subject: string, value: number, part?: string) => {
  const measure = await watchMeasure(store, { ...FIGURES[figure], subject, value, ...(part === undefined ? {} : { part }) });
  await store.db.all("INSERT INTO measure_value (measure_id, entry_id, value, guessed) VALUES (?, ?, ?, false)", measure, entry, value);
};

const least = (v: number | [number, number] | undefined) => (typeof v === "object" ? v[0] : v);

/** Writes what was done, told by the person, in place of all that a watch recognised. A range counts for its low end. Gives it back in words. */
export async function noteExercises(store: Store, entry: number, exercises: Option[]): Promise<string[]> {
  const sheets = await cards(store);
  const found = new Map<string, { name: string; sets: number; reps: number; load: number }>();
  const gear: Record<string, string> = {};
  for (const e of exercises) {
    // A distance or a time is followed by its own measure.
    if (e.unit === "km" || e.unit === "min") continue;
    const name = cardOf(sheets, e.name)?.name ?? e.name;
    const one = found.get(kindOf(name)) ?? { name, sets: 0, reps: 0, load: 0 };
    const sets = least(e.sets) ?? 0;
    found.set(kindOf(name), { name, sets: one.sets + sets, reps: one.reps + (e.unit ? 0 : (least(e.reps) ?? 0) * (sets || 1)), load: Math.max(one.load, least(e.load) ?? 0) });
    if (e.gear) gear[name] = e.gear;
  }
  const details = (await store.measures()).filter((m) => (Object.values(FIGURES) as { key: string }[]).some((f) => f.key === watchKey(m))).map((m) => m.id);
  await store.db.all(`DELETE FROM measure_value WHERE entry_id = ? AND measure_id IN (${[0, ...details].join(", ")})`, entry);
  const add = adder(store, entry);
  const muscles = new Map<string, number>();
  for (const [kind, { name, sets, reps, load }] of found) {
    const part = await knownMuscle(store, name, sheets);
    if (sets) await add("sets", kind, sets, part);
    if (reps) await add("reps", kind, reps);
    if (load) await add("load", kind, load);
    if (part && sets) muscles.set(part, (muscles.get(part) ?? 0) + sets);
  }
  for (const [part, sets] of muscles) await add("muscle", part, sets);
  await store.db.all("UPDATE entry SET data = data || ?::jsonb WHERE id = ?", JSON.stringify({ checked: true, ...(Object.keys(gear).length ? { gear } : {}) }), entry);
  return [...found.values()].map(({ name, sets, reps, load }) => [name, sets && `${sets} sets`, reps && `${reps} reps in all`, load && `${load} kg`].filter(Boolean).join(", "));
}

async function correct(store: Store, entry: number, c: Correction, sheets: Card[], was: string | undefined): Promise<void> {
  const { db } = store;
  const before = await rowsOf(store, entry);
  const add = adder(store, entry);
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
    const part = await muscleOf(store, name, c.muscle, sheets);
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

/** From its card, the watch or an earlier answer. Empty when it is the whole body. */
async function knownMuscle(store: Store, exercise: string, sheets: Card[]): Promise<string | undefined> {
  const part = (await store.measures()).find((m) => watchKey(m) === FIGURES.sets.key && m.subject !== null && same(m.subject, exercise))?.part;
  return part ?? (muscleKey(cardOf(sheets, exercise) ?? { name: exercise }) || undefined);
}

/** When nobody knows, the coach says it once. */
async function muscleOf(store: Store, exercise: string, said: string | null | undefined, sheets: Card[]): Promise<string> {
  if (said === null) return "";
  const muscle = said === undefined ? undefined : kindOf(said);
  if (muscle?.startsWith("muscle_")) return muscle;
  const known = said === undefined ? await knownMuscle(store, exercise, sheets) : undefined;
  if (known !== undefined) return known;
  const { subjects } = LANGUAGES[(await store.person()).language].watch;
  const muscles = Object.keys(subjects).filter((k) => k.startsWith("muscle_")).map((k) => subjects[k]);
  throw new UserError(`Exercises: say in "muscle" what "${exercise}" works most, among: ${muscles.join(", ")}. Null when it is the whole body.`);
}

/** What was planned of one exercise, next to what was done of it or of an alternative. */
export interface Compared {
  planned: Exercise;
  done: Did | null;
  /** What a watch recognised under another name, and could well be this one. To confirm, never to assume. */
  maybe: (Did & { as: string }) | null;
}

/** How well something a watch saw fits what was planned: the muscle, the load, the sets and the place in the session. */
function fit(seen: Did & { muscle: string | null; at: number }, planned: ReturnType<typeof optionsOf>[number], sheets: Card[], at: number): number {
  const card = cardOf(sheets, planned.name);
  const muscle = muscleKey(card ?? { name: planned.name });
  const ends = (v: number | [number, number]) => (typeof v === "number" ? [v, v] : v) as [number, number];
  const ratio = (value: number, [from, to]: [number, number]) => (value < from ? value / from : value > to ? to / value : 1);
  const load = planned.load ?? card?.load;
  const close = seen.load && load !== undefined ? ratio(seen.load, ends(load)) : null;
  return (muscle && seen.muscle ? (muscle === seen.muscle ? 2 : -1) : 0)
    + (close === null ? 0 : close >= 0.85 ? 2 : close >= 0.65 ? 1 : close < 0.45 ? -2 : 0)
    + (seen.sets && planned.sets !== undefined && ratio(seen.sets, ends(planned.sets)) === 1 ? 0.5 : 0)
    + 1.5 * (1 - Math.min(1, 2 * Math.abs(seen.at - at)));
}
const LIKELY = 2.5;

/** Works with what the watch counted and with what the coach noted set by set. */
export async function compare(store: Store, planned: Exercise[], measures: NamedValue[]): Promise<{ compared: Compared[]; unmatched: Did[] }> {
  const known = new Map((await store.measures()).map((m) => [m.id, m]));
  const keys = new Map([...known].map(([id, m]) => [id, watchKey(m)]));
  const sheets = await cards(store);
  const bySubject = Map.groupBy(measures.filter((m) => m.subject !== null && keys.get(m.measure_id) !== FIGURES.muscle.key), (m) => m.subject!);
  const did = [...bySubject].map(([name, own], i) => ({ ...didOf(name, own, keys), muscle: own.map((m) => known.get(m.measure_id)?.part).find(Boolean) ?? null, at: i / bySubject.size }));
  const left = new Set(did);
  const plain = ({ name, sets, reps, load, guessed }: Did): Did => ({ name, sets, reps, load, guessed });
  const named = (name: string) => [name, ...(cardOf(sheets, name)?.also ?? [])];
  const found = new Map<Exercise, Did>();
  for (const test of [same, near])
    for (const e of planned) {
      const hit = found.has(e) ? undefined : [...left].find((d) => optionsOf(e).flatMap((o) => named(o.name)).some((n) => test(n, d.name)));
      if (hit) found.set(e, hit), left.delete(hit);
    }
  const maybe = new Map<Exercise, Did & { as: string }>();
  const pairs = planned.flatMap((e, i) => (found.has(e) ? [] : [...left].filter((d) => d.guessed).flatMap((d) => optionsOf(e).map((o) => ({ e, d, as: o.name, score: fit(d, o, sheets, i / planned.length) })))));
  for (const { e, d, as, score } of pairs.sort((a, b) => b.score - a.score))
    if (score >= LIKELY && !maybe.has(e) && left.delete(d)) maybe.set(e, { ...plain(d), as });
  const shown = (d: Did | undefined) => (d ? plain(d) : null);
  return { compared: planned.map((e) => ({ planned: e, done: shown(found.get(e)), maybe: maybe.get(e) ?? null })), unmatched: [...left].map(plain) };
}

/** What the watch recognised in an entry, next to what it most likely was: for the coach to ask, once. */
export async function toConfirm(store: Store, entry: number): Promise<{ entry_id: number; seen: string; probably: string | null }[]> {
  const [found] = await store.entriesById([entry]);
  if (!found?.measures.some((m) => m.guessed)) return [];
  const { compared, unmatched } = await compare(store, await store.exercisesFor(found.planned_id), found.measures);
  const seen = (d: Did) => [d.name, d.sets && `${d.sets} sets`, d.reps && `about ${d.reps} reps`, d.load && `${d.load} kg`].filter(Boolean).join(", ");
  const names = (e: Exercise) => optionsOf(e).map((o) => o.name).join(" or ");
  return [
    ...compared.flatMap(({ planned, done, maybe }) => { const d = done ?? maybe; return d?.guessed ? [{ entry_id: entry, seen: seen(d), probably: done ? names(planned) : maybe!.as }] : []; }),
    ...unmatched.filter((d) => d.guessed).map((d) => ({ entry_id: entry, seen: seen(d), probably: null })),
  ];
}

const span = (value: number | [number, number] | undefined) => (typeof value === "object" ? value.join("-") : value);

/** One line for the coach. */
export function describeExercise(e: Exercise): string {
  const dose = (o: ReturnType<typeof optionsOf>[number]) => {
    const amount = [span(o.sets) !== undefined && `${span(o.sets)} sets`, span(o.reps) !== undefined && `${span(o.reps)} ${o.unit ?? "reps"}`].filter(Boolean).join(" of ");
    return [amount, span(o.load) !== undefined && `${span(o.load)} kg${o.per_hand ? " in each hand" : ""}`, o.effort, span(o.rest) !== undefined && `rest ${span(o.rest)} s`, o.gear, o.note, ...Object.entries(o.more ?? {}).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join(", ");
  };
  const [first, ...others] = optionsOf(e) as [ReturnType<typeof optionsOf>[number], ...ReturnType<typeof optionsOf>];
  const own = (e.or ?? []).map((o, i) => (typeof o === "string" ? o : `${o.name} (${dose(others[i]!)})`));
  return `- ${e.circuit ? `[circuit ${e.circuit}] ` : ""}${e.pick ? `${e.pick} of: ` : ""}${[first.name, ...own].join(" or ")}: ${dose(first) || "as it comes"}`;
}
