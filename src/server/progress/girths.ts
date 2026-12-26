import type { WatchKey } from "../../languages/index.ts";
import type { MeasureRow } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { ofTheTape, watchKey } from "../data/vocabulary.ts";
import { addDays } from "../time.ts";

/** What a tape follows, from top to bottom. The page says where to put it. */
export const GIRTHS = ["neck", "shoulders", "chest", "waist", "hips", "arm", "flexed_arm", "thigh", "calf"] as const satisfies WatchKey[];
export type GirthKey = (typeof GIRTHS)[number];
interface Change {
  by: number;
  day: string;
}
export interface Girth {
  key: GirthKey;
  /** In centimetres, null when nobody measured it. */
  value: number | null;
  day: string | null;
  /** Against the time before, and against the very first when it is another one. */
  last: Change | null;
  first: Change | null;
}
export interface Tape {
  girths: Girth[];
  /** Lengths that hardly move, such as those of a tailor. */
  others: { name: string; value: number; unit: string }[];
}

/** Days this close make one time, as everywhere a current value is worked out. */
const TIME = 6;
const tenth = (n: number) => Math.round(n * 10) / 10;

/** One value for each time they took the tape, from the latest. */
async function timesOf(store: Store, m: MeasureRow): Promise<{ day: string; value: number }[]> {
  const times: { day: string; values: number[] }[] = [];
  for (const { day, value } of await store.dailyMeans(m.id)) {
    const now = times.at(-1);
    if (now && day >= addDays(now.day, -TIME)) now.values.push(value);
    else times.push({ day, values: [value] });
  }
  return times.map(({ day, values }) => ({ day, value: tenth(values.reduce((a, x) => a + x, 0) / values.length) }));
}

export async function tapeOf(store: Store, measures: Map<WatchKey, MeasureRow>): Promise<Tape> {
  const girths: Girth[] = [];
  for (const key of GIRTHS) {
    const m = measures.get(key);
    const [now, ...before] = m?.unit === "cm" ? await timesOf(store, m) : [];
    const change = (then: { day: string; value: number } | undefined) => (now && then ? { by: tenth(now.value - then.value), day: then.day } : null);
    girths.push({ key, value: now?.value ?? null, day: now?.day ?? null, last: change(before[0]), first: before.length > 1 ? change(before.at(-1)) : null });
  }
  const others: Tape["others"] = [];
  for (const m of await store.measures()) {
    if (!ofTheTape(m) || watchKey(m)) continue;
    const [now] = await timesOf(store, m);
    if (now) others.push({ name: m.subject ? `${m.name}, ${m.subject}` : m.name, value: now.value, unit: m.unit });
  }
  return { girths, others };
}
