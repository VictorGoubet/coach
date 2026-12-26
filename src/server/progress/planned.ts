import type { Store } from "../data/store.ts";
import { isNote } from "../data/vocabulary.ts";
import { addDays, bucketStart, weekStart } from "../time.ts";
import { takesPlace } from "../training/days.ts";

export interface Kept {
  start: string;
  planned: number;
  /** Planned or not. */
  done: number;
  /** Of those done, nobody said anything of them. */
  supposed: number;
}
export interface Rhythm {
  /** Every sport together first, then one by one, the most planned first. */
  lines: { type: string | null; weeks: Kept[] }[];
}
type Counted = Omit<Kept, "start"> & { day: string; type: string };

const WEEKS = 12;

/** What was taken out of the plan was expected by nobody. */
async function counted(store: Store, from: string): Promise<Counted[]> {
  const today = await store.today();
  const planned = (await store.planned(from, today)).filter((p) => p.end >= from && !isNote(p) && (p.end < today || p.state === "confirmed") && takesPlace(p) && (p.silence === "done" || (p.silence === "optional" && p.state === "confirmed")));
  return [
    ...planned.map((p) => ({ day: p.end, type: p.type.toLowerCase(), planned: 1, done: p.state === "supposed" || p.state === "confirmed" ? 1 : 0, supposed: p.state === "supposed" ? 1 : 0 })),
    ...(await store.unplanned(from)).map((e) => ({ day: e.day, type: e.type.toLowerCase(), planned: 0, done: 1, supposed: 0 })),
  ];
}

/** One step after the other since the first thing planned, those with nothing included. */
function inSteps(items: Counted[], by: "week" | "month", last: string): Kept[] {
  const found = Map.groupBy(items, (x) => bucketStart(x.day, by));
  const first = items.filter((x) => x.planned).map((x) => bucketStart(x.day, by)).sort()[0];
  const steps: Kept[] = [];
  for (let start = first; start && start <= last; start = bucketStart(addDays(start, by === "week" ? 7 : 31), by)) {
    const sum = (key: "planned" | "done" | "supposed") => (found.get(start!) ?? []).reduce((n, x) => n + x[key], 0);
    steps.push({ start, planned: sum("planned"), done: sum("done"), supposed: sum("supposed") });
  }
  return steps;
}

export const plannedAndDone = async (store: Store, from: string, by: "week" | "month"): Promise<Kept[]> => inSteps(await counted(store, bucketStart(from, by)), by, await store.today());

/** Week after week, what was done next to what was planned. This week is not over: it would end every curve with a fall. */
export async function rhythm(store: Store): Promise<Rhythm> {
  const monday = weekStart(await store.today());
  const items = await counted(store, addDays(monday, -7 * WEEKS));
  const last = addDays(monday, -7);
  const all = inSteps(items, "week", last);
  const planned = (weeks: Kept[]) => weeks.reduce((n, w) => n + w.planned, 0);
  const types = [...Map.groupBy(items.filter((x) => x.type), (x) => x.type)].map(([type, found]) => ({ type, weeks: inSteps(found, "week", last) })).filter((x) => x.weeks.length > 1);
  return { lines: [{ type: null, weeks: all }, ...types.sort((a, b) => planned(b.weeks) - planned(a.weeks))] };
}
