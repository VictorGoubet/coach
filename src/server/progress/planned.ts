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
export interface Week extends Kept {
  /** False before anything was planned at all: there is nothing to compare with. */
  agreed: boolean;
  /** False for this week. */
  over: boolean;
}
export interface Rhythm {
  /** Too few weeks of program behind them to say much. */
  early: boolean;
  /** Every sport together first, then one by one, the most frequent first. */
  lines: { type: string | null; weeks: Week[] }[];
}
type Counted = Omit<Kept, "start"> & { day: string; type: string };

const WEEKS = 12;
/** Until so many weeks of program are over, this one shows too. */
const FEW = 4;

/** What was taken out of the plan was expected by nobody. */
async function counted(store: Store, from: string, to?: string): Promise<Counted[]> {
  const today = await store.today();
  const planned = (await store.planned(from, to ?? today)).filter((p) => p.end >= from && !isNote(p) && (to || p.end < today || p.state === "confirmed") && takesPlace(p) && (p.silence === "done" || (p.silence === "optional" && p.state === "confirmed")));
  return [
    ...planned.map((p) => ({ day: p.end, type: p.type.toLowerCase(), planned: 1, done: p.state === "supposed" || p.state === "confirmed" ? 1 : 0, supposed: p.state === "supposed" ? 1 : 0 })),
    ...(await store.unplanned(from)).map((e) => ({ day: e.day, type: e.type.toLowerCase(), planned: 0, done: 1, supposed: 0 })),
  ];
}

/** One step after the other since the first day given, those with nothing included. */
const firstPlanned = (items: Counted[]) => items.filter((x) => x.planned).map((x) => x.day).sort()[0];
function inSteps(items: Counted[], by: "week" | "month", last: string, since = firstPlanned(items)): Kept[] {
  const found = Map.groupBy(items, (x) => bucketStart(x.day, by));
  const first = since && bucketStart(since, by);
  const steps: Kept[] = [];
  for (let start = first; start && start <= last; start = bucketStart(addDays(start, by === "week" ? 7 : 31), by)) {
    const sum = (key: "planned" | "done" | "supposed") => (found.get(start!) ?? []).reduce((n, x) => n + x[key], 0);
    steps.push({ start, planned: sum("planned"), done: sum("done"), supposed: sum("supposed") });
  }
  return steps;
}

export const plannedAndDone = async (store: Store, from: string, by: "week" | "month"): Promise<Kept[]> => inSteps(await counted(store, bucketStart(from, by)), by, await store.today());

/** Week after week, what was done next to what was planned, with what was done before any program. */
export async function rhythm(store: Store): Promise<Rhythm> {
  const monday = weekStart(await store.today());
  const items = await counted(store, addDays(monday, -7 * WEEKS), addDays(monday, 6));
  const planned = firstPlanned(items);
  const agreed = planned && weekStart(planned);
  const early = !agreed || agreed > addDays(monday, -7 * FEW);
  const weeks = (found: Counted[]): Week[] =>
    inSteps(found, "week", early ? monday : addDays(monday, -7), found.map((x) => x.day).sort()[0]).map((w) => ({ ...w, agreed: agreed !== undefined && w.start >= agreed, over: w.start < monday }));
  const size = ({ weeks: all }: { weeks: Week[] }) => all.reduce((n, w) => n + Math.max(w.planned, w.done), 0);
  const types = [...Map.groupBy(items.filter((x) => x.type), (x) => x.type)].map(([type, found]) => ({ type, weeks: weeks(found) })).filter((x) => x.weeks.length);
  return { early, lines: [{ type: null, weeks: weeks(items) }, ...types.sort((a, b) => size(b) - size(a))] };
}
