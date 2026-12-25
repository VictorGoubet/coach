import { type WatchKey } from "../languages/index.ts";
import { type Bucket, type Reduction, UserError } from "./schemas.ts";
import { type StatsResult, stats } from "./stats.ts";
import { DETAILS, type MeasureRow, type Store, watchKey } from "./store.ts";
import { addDays, weekStart } from "./time.ts";

/** A measure over a period, summed up the way its own data allows. */
export interface Trend {
  id: number;
  key: WatchKey | null;
  name: string;
  subject: string | null;
  unit: string;
  description: string;
  agg: Reduction;
  by: Exclude<Bucket, "total">;
  value: number | null;
  previous: number | null;
  days: number;
  /** Most of it was measured without the night it needs. */
  unreliable: boolean;
  points: { start: string; value: number }[];
}

const PERIODS = [28, 90, 365, 3650] as const;
/** Enough in a list: the other details of an exercise are read in the activity. */
const LISTED: (WatchKey | null)[] = ["muscle_sets", "exercise_load"];
/** Said by the day, even when the watch missed some. */
const EVERY_DAY: (WatchKey | null)[] = ["sleep", "steps", "pushes", "energy"];
const bucketOf = (days: number): Trend["by"] => (days <= 28 ? "day" : days <= 365 ? "week" : "month");

function period(input: string | undefined): number {
  const days = Number(input ?? 90);
  if (!(PERIODS as readonly number[]).includes(days)) throw new UserError(`Choose a period among ${PERIODS.join(", ")} days.`);
  return days;
}

/**
 * What adds up now and then (kilometres, hours) is worth its total. What comes almost every day (steps, sleep) is worth
 * its average day. A best stays a best.
 */
function howToSum(m: MeasureRow, days: number, span: number): Reduction {
  if (EVERY_DAY.includes(watchKey(m))) return "mean";
  if (m.daily === "sum") return days >= span * 0.85 ? "mean" : "sum";
  return m.daily === "max" && days < span * 0.6 ? "max" : m.daily === "min" ? "min" : "mean";
}

async function compute(store: Store, m: MeasureRow, days: number): Promise<Trend & { stats: StatsResult }> {
  const today = await store.today();
  const by = bucketOf(days);
  const first = addDays(today, 1 - days);
  // Whole weeks and months only: a cut first bucket would look like a drop.
  const from = by === "week" ? weekStart(first) : by === "month" ? `${first.slice(0, 7)}-01` : first;
  const q = { name: m.name, ...(m.subject === null ? {} : { subject: m.subject }) };
  const count = await stats(store, { ...q, agg: "mean", by, from });
  const start = count.buckets[0]?.start ?? from;
  const agg = howToSum(m, count.days, Math.max(7, Math.min(days, (Date.parse(today) - Date.parse(start)) / 86_400_000 + 1)));
  const result = agg === "mean" ? count : await stats(store, { ...q, agg, by, from });
  const before = days === PERIODS.at(-1) ? null : await stats(store, { ...q, agg, from: addDays(from, -days), to: addDays(from, -1) });
  return {
    stats: result,
    id: m.id, key: watchKey(m), name: m.name, subject: m.subject, unit: m.unit, description: m.description, agg, by, value: result.value, days: result.days,
    unreliable: await store.mostlyUnreliable(m, from),
    previous: before?.value ?? null, points: result.buckets.flatMap((b) => (b.value === null ? [] : [{ start: b.start, value: b.value }])),
  };
}

/** Every measure with something to compare, the best filled first. */
export async function trends(store: Store, input?: string): Promise<Trend[]> {
  const days = period(input);
  const today = await store.today();
  const filled = await store.db.all<{ measure_id: number }>(
    `SELECT v.measure_id FROM measure_value v LEFT JOIN entry e ON e.id = v.entry_id LEFT JOIN planned p ON p.id = v.planned_id
     WHERE e.replaced_by IS NULL AND ${await store.trusted()} AND coalesce(e.day, p.end_day) BETWEEN ? AND ? GROUP BY v.measure_id HAVING count(DISTINCT coalesce(e.day, p.end_day)) >= 2`,
    addDays(today, 1 - days), today,
  );
  const worth = new Set(filled.map((r) => r.measure_id));
  const found: Trend[] = [];
  for (const m of await store.measures()) {
    if (!worth.has(m.id)) continue;
    const key = watchKey(m);
    if (DETAILS.includes(key) && !LISTED.includes(key)) continue;
    const { stats: _, ...one } = await compute(store, m, days);
    if (one.value !== null) found.push(one);
  }
  return found.sort((a, b) => b.days - a.days || a.id - b.id);
}

export async function trend(store: Store, id: number, input?: string): Promise<Trend & { stats: StatsResult }> {
  const m = (await store.measures()).find((x) => x.id === id);
  if (!m) throw new UserError(`Measure ${id} does not exist.`, 404);
  return compute(store, m, period(input));
}
