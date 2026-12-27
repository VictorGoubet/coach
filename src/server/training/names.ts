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

/** Of an exercise written on several lines, the load that says how strong they are. */
export const topLoad = (lines: Option[]): Option["load"] =>
  lines.map((o) => o.load).filter((load) => load !== undefined).reduce<Option["load"]>((top, load) => (top === undefined || ends(load)[1] > ends(top)[1] ? load : top), undefined);

/** What was done of one exercise. */
export interface Did {
  name: string;
  sets: number | null;
  reps: number | null;
  load: number | null;
  /** A source recognised it by itself, and nobody checked. */
  guessed: boolean;
}

/** What was done of one exercise, a line for the sets that are alike. Works with what a watch counted and with what was noted set by set. */
export function linesOf(name: string, own: Pick<NamedValue, "measure_id" | "unit" | "value" | "group" | "guessed">[], keys: Map<string, WatchKey | null>): Did[] {
  const found: Did[] = [];
  for (const [group, line] of Map.groupBy(own, (m) => m.group)) {
    const values = (...wanted: WatchKey[]) => line.filter((m) => wanted.includes(keys.get(m.measure_id)!)).map((m) => m.value);
    const sets = values("exercise_sets", "sets")[0] ?? (group === null ? null : 1);
    const [total] = values("exercise_reps");
    const each = values("repetitions");
    const loads = line.filter((m) => m.unit === "kg").map((m) => m.value);
    const load = loads.length ? Math.max(...loads) : null;
    const reps = total !== undefined && sets ? Math.round(total / sets) : each.length ? Math.round(sum(each) / each.length) : null;
    const last = found.at(-1);
    if (last?.sets && sets && last.reps === reps && last.load === load) last.sets += sets;
    else found.push({ name, sets, reps, load, guessed: line.some((m) => m.guessed) });
  }
  return found;
}

/** The lines in one, when only one can be said: the heaviest sets, with the repetitions they had. */
export function didOf(lines: Did[]): Did {
  const load = Math.max(...lines.map((l) => l.load ?? 0));
  const top = lines.filter((l) => (l.load ?? 0) === load);
  const told = top.filter((l) => l.reps !== null);
  return {
    ...top[0]!, guessed: lines.some((l) => l.guessed), sets: top.every((l) => l.sets === null) ? null : sum(top.map((l) => l.sets ?? 0)),
    reps: told.length ? Math.round(sum(told.map((l) => l.reps! * (l.sets ?? 1))) / sum(told.map((l) => l.sets ?? 1))) : null,
  };
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
