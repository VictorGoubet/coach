import { type WatchKey } from "../../languages/index.ts";
import type { MeasureRow } from "../data/model.ts";
import { type Bucket, type Reduction, UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { DETAILS, HEALTH, type Nutrient, normal, nutrientOf, ofTheTape, watchKey } from "../data/vocabulary.ts";
import { addDays, bucketStart, diffDays } from "../time.ts";
import { named, stats, type StatsResult } from "./stats.ts";

/** The two sides of how they get to their goals, then what their body and their days say. */
export const FIELDS = ["sport", "nutrition", "health"] as const;

/** A measure over a period, summed up the way its own data allows. */
export interface Trend {
  id: number;
  key: WatchKey | null;
  field: (typeof FIELDS)[number];
  nutrient: Nutrient | null;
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
  /** A source recognised it by itself and nobody checked. */
  guessed: boolean;
  points: { start: string; value: number }[];
}

export const PERIODS = [28, 90, 365, 3650] as const;
/** Enough in a list: the other details of an exercise are read in the activity. */
const LISTED: (WatchKey | null)[] = ["muscle_sets", "exercise_load"];
/** Said by the day, even when the watch missed some. */
const EVERY_DAY: (WatchKey | null)[] = ["sleep", "steps", "pushes", "energy"];
const bucketOf = (days: number): Trend["by"] => (days <= 28 ? "day" : days <= 365 ? "week" : "month");

export function period(input: string | undefined): number {
  const days = Number(input ?? 90);
  if (!(PERIODS as readonly number[]).includes(days)) throw new UserError(`Choose a period among ${PERIODS.join(", ")} days.`);
  return days;
}

/**
 * What adds up now and then (kilometres, hours) is worth its total. What comes almost every day (steps, sleep) is worth
 * its average day. A best stays a best.
 */
function howToSum(m: MeasureRow, days: number, span: number): Reduction {
  if (EVERY_DAY.includes(watchKey(m)) || isFood(m)) return "mean";
  if (m.daily === "sum") return days >= span * 0.85 ? "mean" : "sum";
  return m.daily === "max" && days < span * 0.6 ? "max" : m.daily === "min" ? "min" : "mean";
}

export const isFood = (m: MeasureRow) => nutrientOf(m) !== null || normal(m.domain ?? "") === "nutrition";

/** Only told next to something that is no activity (a mood, a weight): it says how they are. */
async function fieldsOf(store: Store): Promise<(m: MeasureRow) => Trend["field"]> {
  const homes = await store.homes();
  const activities = new Set((await store.activityTypes()).map((x) => x.type));
  return (m) => {
    if (isFood(m)) return "nutrition";
    const home = homes.get(m.id);
    return HEALTH.includes(watchKey(m)) || ofTheTape(m) || (home !== undefined && !activities.has(home)) ? "health" : "sport";
  };
}

/** The first day `compute` needs, the period before included. */
const startOf = (today: string, days: number) => addDays(bucketStart(addDays(today, 1 - days), bucketOf(days)), days === PERIODS.at(-1) ? 0 : -days);

async function compute(store: Store, m: MeasureRow, field: Trend["field"], days: number, type?: string): Promise<Trend & { stats: StatsResult }> {
  const today = await store.today();
  const by = bucketOf(days);
  const first = addDays(today, 1 - days);
  // Whole weeks and months only: a cut first bucket would look like a drop.
  const from = bucketStart(first, by);
  const q = { ...named(m), ...(type === undefined ? {} : { type }) };
  const count = await stats(store, { ...q, agg: "mean", by, from });
  const start = count.buckets[0]?.start ?? from;
  const agg = howToSum(m, count.days, Math.max(7, Math.min(days, diffDays(start, today) + 1)));
  const result = agg === "mean" ? count : await stats(store, { ...q, agg, by, from });
  const before = days === PERIODS.at(-1) ? null : await stats(store, { ...q, agg, from: addDays(from, -days), to: addDays(from, -1) });
  return {
    stats: result,
    id: m.id, key: watchKey(m), field, nutrient: nutrientOf(m), name: m.name, subject: m.subject, unit: m.unit, description: m.description, agg, by, value: result.value, days: result.days,
    guessed: DETAILS.includes(watchKey(m)) && result.estimated === true,
    unreliable: await store.mostlyUnreliable(m, from),
    previous: before?.value ?? null, points: result.buckets.flatMap((b) => (b.value === null ? [] : [{ start: b.start, value: b.value }])),
  };
}

/** The measures with something to compare, the best filled first. */
export async function trends(store: Store, input: string | undefined, { type, wanted = () => true }: { type?: string | undefined; wanted?: (m: MeasureRow) => boolean } = {}): Promise<Trend[]> {
  const days = period(input);
  const today = await store.today();
  const filled = await store.db.all<{ measure_id: number }>(
    `SELECT v.measure_id FROM measure_value v LEFT JOIN entry e ON e.id = v.entry_id LEFT JOIN planned p ON p.id = v.planned_id
     WHERE e.replaced_by IS NULL AND ${await store.trusted()} AND coalesce(e.day, p.end_day) BETWEEN ? AND ? ${type === undefined ? "" : "AND coalesce(e.type, p.type) = ?"}
     GROUP BY v.measure_id HAVING count(DISTINCT coalesce(e.day, p.end_day)) >= 2`,
    addDays(today, 1 - days), today, ...(type === undefined ? [] : [type]),
  );
  const worth = new Set(filled.map((r) => r.measure_id));
  const kept = (await store.measures()).filter((m) => {
    const key = watchKey(m);
    return worth.has(m.id) && wanted(m) && key !== "all_out" && (!DETAILS.includes(key) || LISTED.includes(key));
  });
  await store.gather(kept.map((m) => m.id), startOf(today, days));
  const fieldOf = await fieldsOf(store);
  const found: Trend[] = [];
  for (const m of kept) {
    const { stats: _, ...one } = await compute(store, m, fieldOf(m), days, type);
    if (one.value !== null) found.push(one);
  }
  return found.sort((a, b) => b.days - a.days || a.id - b.id);
}

export async function trend(store: Store, id: number, input?: string, type?: string): Promise<Trend & { stats: StatsResult }> {
  const m = (await store.measures()).find((x) => x.id === id);
  if (!m) throw new UserError(`Measure ${id} does not exist.`, 404);
  return compute(store, m, (await fieldsOf(store))(m), period(input), type);
}
