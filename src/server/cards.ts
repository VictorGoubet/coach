import { LANGUAGES } from "../languages/index.ts";
import { type Did, FIGURES, type Option, didOf, kindOf, optionsOf, same } from "./names.ts";
import { closePictures, pictureOf } from "./pictures.ts";
import type { CardData, CardInput, Exercise } from "./schemas.ts";
import { UserError } from "./schemas.ts";
import { type Store, BELIEVED } from "./store.ts";
import { normal, watchKey } from "./vocabulary.ts";

/** What is true of an exercise whatever the session. */
export type Card = CardData & { name: string };

export const cards = async (store: Store): Promise<Card[]> =>
  (await store.db.all<{ name: string; data: CardData }>("SELECT name, data FROM exercise WHERE person_id = ? ORDER BY id", store.personId)).map((r) => ({ ...r.data, name: r.name }));

/** By its name, or by another one the person gives it. */
export const cardOf = (all: Card[], name: string): Card | undefined =>
  all.find((c) => normal(c.name) === normal(name)) ?? all.find((c) => [c.name, ...(c.also ?? [])].some((n) => same(n, name)));

const picture = ({ name, picture: asked }: Card) => {
  if (asked) return pictureOf(asked);
  const kind = kindOf(name);
  return pictureOf(kind.replaceAll("_", " ")) ?? pictureOf(name) ?? null;
};
/** In the words of the sources, empty when nobody knows. */
export function muscleKey(card: Card): string {
  const told = card.muscles?.map(kindOf).find((k) => k.startsWith("muscle_"));
  return told ?? picture(card)?.muscle ?? "";
}

/** The picture an exercise has, then others close to it, or to the English words given, for the coach to look at. */
export async function picturesFor(store: Store, name: string, like?: string): Promise<{ chosen: string | null; others: string[] }> {
  const card = cardOf(await cards(store), name) ?? { name };
  const chosen = picture(card)?.id ?? null;
  const wanted = like ?? card.picture ?? chosen ?? name;
  const others = [pictureOf(wanted)?.id, ...closePictures(wanted)].filter((id) => id !== undefined && id !== chosen) as string[];
  return { chosen, others: [...new Set(others)].slice(0, 4) };
}

export async function saveCard(store: Store, { name, rename, remove, ...change }: CardInput): Promise<{ name: string; picture: string | null; close: string[] } | undefined> {
  const rows = await store.db.all<{ id: number; name: string; data: CardData }>("SELECT id, name, data FROM exercise WHERE person_id = ?", store.personId);
  const own = cardOf(rows.map((r) => ({ ...r.data, name: r.name })), name);
  const old = rows.find((r) => r.name === own?.name);
  if (remove) {
    if (!old) throw new UserError(`No card is called "${name}".`, 404);
    await store.db.all("DELETE FROM exercise WHERE id = ?", old.id);
    return undefined;
  }
  const data = Object.fromEntries(Object.entries({ ...old?.data, ...change }).filter(([, v]) => v !== null && v !== undefined)) as CardData;
  const known = rename && rename !== (old?.name ?? name) ? [old?.name ?? name] : [];
  if (known.length) data.also = [...new Set([...(data.also ?? []), ...known])].filter((n) => n !== rename);
  if (old) await store.db.all("UPDATE exercise SET name = ?, data = ? WHERE id = ?", rename ?? old.name, JSON.stringify(data), old.id);
  else await store.db.all("INSERT INTO exercise (person_id, name, data) VALUES (?, ?, ?)", store.personId, rename ?? name, JSON.stringify(data));
  const found = picture({ ...data, name: rename ?? old?.name ?? name })?.id ?? null;
  return { name: rename ?? old?.name ?? name, picture: found, close: change.picture && !pictureOf(change.picture) ? closePictures(change.picture) : [] };
}

/** One time an exercise was done. */
export type Time = Did & { day: string; gear: string | null };

/** Everything done of every exercise, oldest first. */
async function times(store: Store): Promise<Time[]> {
  const keys = new Map((await store.measures()).filter((m) => m.subject !== null).map((m) => [m.id, watchKey(m)]));
  const wanted = (await store.measures()).filter((m) => m.subject !== null && keys.get(m.id) !== FIGURES.muscle.key && (m.unit === "kg" || ["exercise_sets", "exercise_reps", "sets", "repetitions"].includes(keys.get(m.id) ?? "")));
  if (!wanted.length) return [];
  const subjects = new Map(wanted.map((m) => [m.id, m]));
  const rows = await store.db.all<{ entry: number; day: string; gear: Record<string, string> | null; measure_id: number; value: number; group: number | null; guessed: boolean }>(
    `SELECT e.id AS entry, e.day, e.data->'gear' AS gear, v.measure_id, v.value, v.series AS "group", coalesce(v.guessed, false) AS guessed
     FROM measure_value v JOIN entry e ON e.id = v.entry_id
     WHERE e.person_id = ? AND e.replaced_by IS NULL AND e.auto IS DISTINCT FROM 'waiting' AND ${BELIEVED} AND v.measure_id IN (${wanted.map(() => "?").join(", ")}) ORDER BY e.day, e.id, v.id`,
    store.personId, ...wanted.map((m) => m.id),
  );
  return [...Map.groupBy(rows, (r) => `${r.entry} ${subjects.get(r.measure_id)!.subject}`).values()].map((own) => {
    const { day, gear, measure_id } = own[0]!;
    const name = subjects.get(measure_id)!.subject!;
    return { ...didOf(name, own.map((r) => ({ ...r, unit: subjects.get(r.measure_id)!.unit })), keys), day, gear: Object.entries(gear ?? {}).find(([n]) => same(n, name))?.[1] ?? null };
  });
}

/** An exercise with everything known of it: the session says how much, its card what it is, the journal how it went. */
export interface Step extends Option {
  picture: string | null;
  muscles: string[];
  last: Time | null;
  /** Never from what a watch believes it saw. */
  record: Time | null;
  usual: number | null;
  /** Its load each time, oldest first. */
  loads: { day: string; load: number; reps: number | null }[];
}
export interface Block {
  circuit: string | null;
  steps: { pick: number | null; options: Step[] }[];
}

/** From this many times on, a load no other time comes near is a mistake, not a record. */
const ENOUGH = 3;
const NEAR = 2 / 3;
const believable = (times: (Time & { load: number })[]) =>
  times.length < ENOUGH ? times : times.filter((t) => times.some((other) => other !== t && other.load >= t.load * NEAR));

const middle = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor((values.length - 1) / 2)] ?? null;

/** Reads the cards and the journal once, for as many exercises as wanted. */
export async function known(store: Store) {
  const [sheets, done, { language }] = [await cards(store), await times(store), await store.person()];
  return function step(o: Option): Step {
    const card = cardOf(sheets, o.name) ?? { name: o.name };
    const gear = o.gear ?? card.gear;
    const all = done.filter((t) => [card.name, o.name, ...(card.also ?? [])].some((n) => same(n, t.name)) && (!t.gear || !gear || same(t.gear, gear)));
    // What was checked says more than what a watch believes it saw.
    const sure = all.filter((t) => !t.guessed);
    const own = sure.length ? sure : all;
    const loaded = believable(own.filter((t): t is Time & { load: number } => t.load !== null && t.load > 0));
    const muscles = card.muscles ?? [muscleKey(card)].filter(Boolean).map((k) => LANGUAGES[language].watch.subjects[k]!);
    const { also: _also, muscles: _muscles, picture: _picture, name: _name, more, note, ...usual } = card;
    return {
      ...usual, ...(note ? { note } : {}), ...o, ...(more || o.more ? { more: { ...more, ...o.more } } : {}),
      picture: picture(card)?.id ?? null, muscles, last: own.at(-1) ?? null,
      record: loaded.filter((t) => !t.guessed).reduce<Time | null>((best, t) => (best === null || t.load > best.load! ? t : best), null),
      usual: middle(loaded.slice(-5).map((t) => t.load)),
      loads: loaded.slice(-12).map(({ day, load, reps }) => ({ day, load, reps })),
    };
  };
}

/** Exercises that follow one another go together. */
export async function blocks(store: Store, exercises: Exercise[]): Promise<Block[]> {
  if (!exercises.length) return [];
  const step = await known(store);
  const found: Block[] = [];
  for (const e of exercises) {
    const one = { pick: e.pick ?? null, options: optionsOf(e).map(step) };
    const last = found.at(-1);
    if (e.circuit && last?.circuit === e.circuit) last.steps.push(one);
    else found.push({ circuit: e.circuit ?? null, steps: [one] });
  }
  return found;
}

/** What a session holds besides exercises: a warm-up, an easy start, a whole sport. */
async function isExercise(store: Store, sheets: Card[], planned: Option[]) {
  const types = new Set((await store.db.all<{ type: string }>("SELECT type FROM entry WHERE person_id = ? UNION SELECT type FROM planned WHERE person_id = ?", store.personId, store.personId)).map((r) => normal(r.type)));
  return (name: string) => {
    const card = cardOf(sheets, name) ?? { name };
    if (muscleKey(card) || card.muscles?.length) return true;
    const steps = planned.filter((o) => same(o.name, name));
    return !types.has(normal(name)) && (!steps.length || steps.some((o) => o.load !== undefined || (o.reps !== undefined && (!o.unit || (o.unit === "s" && o.sets !== undefined)))));
  };
}

/** The card of every exercise planned, done or described, for the coach. */
export async function allCards(store: Store, planned: Exercise[]): Promise<object[]> {
  const [step, sheets, options] = [await known(store), await cards(store), planned.flatMap(optionsOf)];
  const real = await isExercise(store, sheets, options);
  const names: string[] = [];
  for (const n of [...sheets.map((c) => c.name), ...options.map((o) => o.name), ...(await times(store)).map((t) => t.name)])
    if (!names.some((k) => same(k, n)) && (cardOf(sheets, n)?.name ?? n) === n && real(n)) names.push(n);
  return names.map((name) => {
    const { loads, ...rest } = step({ name });
    const first = loads[0];
    const card = cardOf(sheets, name);
    const agreed = options.find((o) => o.load !== undefined && [name, ...(card?.also ?? [])].some((n) => same(n, o.name)))?.load;
    return {
      ...rest, ...(rest.usual === null && agreed !== undefined ? { usual: agreed, usual_from: "the program, never noted in a session yet" } : {}),
      ...(card?.also?.length ? { also: card.also } : {}), ...(first && loads.length > 1 ? { progress: `${first.load} kg on ${first.day}, ${loads.at(-1)!.load} kg on ${loads.at(-1)!.day}` } : {}),
    };
  });
}
