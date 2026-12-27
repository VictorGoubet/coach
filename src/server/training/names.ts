import { LANGUAGES, LANGUAGE_CODES, type WatchKey } from "../../languages/index.ts";
import type { NamedValue } from "../data/model.ts";
import type { Exercise, Reduction } from "../data/schemas.ts";
import { normal } from "../data/vocabulary.ts";

/** What there is to say of an exercise, and of the muscle it works. */
export const FIGURES = {
  sets: { key: "exercise_sets", unit: "", daily: "sum" },
  reps: { key: "exercise_reps", unit: "", daily: "sum" },
  load: { key: "exercise_load", unit: "kg", daily: "max" },
  muscle: { key: "muscle_sets", unit: "", daily: "sum" },
} as const satisfies Record<string, { key: WatchKey; unit: string; daily: Reduction }>;
export type ExerciseFigure = keyof typeof FIGURES;

/** The same few names are compared thousands of times. */
function remembered(work: (name: string) => string, most = 5000) {
  const known = new Map<string, string>();
  return (name: string) => {
    let found = known.get(name);
    if (found === undefined) {
      if (known.size >= most) known.clear();
      known.set(name, (found = work(name)));
    }
    return found;
  };
}

/** The plus of a grade is part of it: 6B+ is not 6B. */
const words = (name: string) => (normal(name).match(/[\p{L}\p{N}]+\+*/gu) ?? []).map((w) => (w.length > 3 && !w.endsWith("ss") ? w.replace(/s$/, "") : w));
/** One or several, "tractions" are "traction". */
const plain = remembered((name: string) => words(name).join(" ") || normal(name));

let kinds: Map<string, string> | undefined;
/** The word sources use for a name written in any language. */
export function kindOf(name: string): string {
  kinds ??= new Map(LANGUAGE_CODES.flatMap((l) => Object.entries(LANGUAGES[l].watch.subjects).flatMap(([kind, said]) => [[plain(kind.replaceAll("_", " ")), kind], [plain(said), kind]] as [string, string][])).toReversed());
  return kinds.get(plain(name)) ?? name;
}
export const same = (a: string, b: string) => plain(a) === plain(b) || kindOf(a) === kindOf(b);

/** "Bench press" also names "bench press with a bar". */
export const near = (a: string, b: string) => {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length) as [string[], string[]];
  return short.length > 0 && short.every((w) => long.includes(w));
};

/** One thing to do: the exercise itself, or something that does as well, with its own load. */
export type Option = Omit<Exercise, "or" | "pick" | "circuit">;
/** An alternative takes the sets and repetitions of the first one unless it has its own, never its load. */
export function optionsOf({ or = [], pick: _pick, circuit: _circuit, ...first }: Exercise): Option[] {
  const { sets, reps, unit, rest } = first;
  return [first, ...or.map((o) => ({ ...(sets === undefined ? {} : { sets }), ...(reps === undefined ? {} : { reps }), ...(unit === undefined ? {} : { unit }), ...(rest === undefined ? {} : { rest }), ...(typeof o === "string" ? { name: o } : o) }))];
}

/** A figure or a range, as a range. */
export const ends = (v: number | [number, number]): [number, number] => (typeof v === "number" ? [v, v] : v);

/** What was done of one exercise. */
export interface Did {
  name: string;
  sets: number | null;
  reps: number | null;
  load: number | null;
  /** A source recognised it by itself, and nobody checked. */
  guessed: boolean;
}

/** Works with what a watch counted and with what was noted set by set. */
export function didOf(name: string, own: Pick<NamedValue, "measure_id" | "unit" | "value" | "group" | "guessed">[], keys: Map<string, WatchKey | null>): Did {
  const values = (...wanted: WatchKey[]) => own.filter((m) => wanted.includes(keys.get(m.measure_id)!)).map((m) => m.value);
  const [counted] = values("exercise_sets", "sets");
  const groups = new Set(own.flatMap((m) => m.group ?? [])).size;
  const sets = counted ?? (groups || null);
  const [total] = values("exercise_reps");
  const each = values("repetitions");
  const loads = own.filter((m) => m.unit === "kg").map((m) => m.value);
  return {
    name, sets, guessed: own.some((m) => m.guessed), load: loads.length ? Math.max(...loads) : null,
    reps: total !== undefined && sets ? Math.round(total / sets) : each.length ? Math.round(each.reduce((a, b) => a + b, 0) / each.length) : null,
  };
}
