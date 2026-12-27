import type { NamedValue } from "../data/model.ts";
import type { Exercise } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { watchKey } from "../data/vocabulary.ts";
import { type Write, put } from "../memory/history.ts";
import { exercise, own } from "../memory/names.ts";
import { type Card, cards, cardOf, muscleKey } from "./cards.ts";
import { type Did, FIGURES, type Option, didOf, ends, near, optionsOf, same } from "./names.ts";

const TOLD = ["sets", "reps", "load"] as const;

const least = (v: number | [number, number] | undefined) => (v === undefined ? 0 : ends(v)[0]);

/** Writes what was done, told by the person, in place of all that a watch recognised. A range counts for its low end. Gives it back in words. */
export async function noteExercises(w: Write, moment: number, exercises: Option[]): Promise<string[]> {
  const found = new Map<number, { name: string; sets: number; reps: number; load: number }>();
  for (const e of exercises) {
    // A distance or a time is followed by its own measure.
    if (e.unit === "km" || e.unit === "min") continue;
    const { id, name, card } = await exercise(w, e.name, e.gear);
    const one = found.get(id) ?? { name: card.on ?? name, sets: 0, reps: 0, load: 0 };
    const sets = least(e.sets);
    found.set(id, { ...one, sets: one.sets + sets, reps: one.reps + (e.unit ? 0 : least(e.reps) * (sets || 1)), load: Math.max(one.load, least(e.load)) });
  }
  await w.db.all("DELETE FROM value USING label l WHERE l.id = value.of AND value.moment = ? AND value.trust <> 'planned' AND l.kind IN ('exercise', 'muscle')", moment);
  for (const [of, all] of found)
    for (const figure of TOLD) if (all[figure]) await put(w, "value", { measure: (await own(w, "measure", FIGURES[figure].key)).id, moment, of, value: all[figure], trust: "told" });
  return [...found.values()].map(({ name, sets, reps, load }) => [name, sets && `${sets} sets`, reps && `${reps} reps in all`, load && `${load} kg`].filter(Boolean).join(", "));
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
