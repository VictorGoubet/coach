import type { LifeEvent, MeasureRow, Target } from "../data/model.ts";
import { type Bucket, type Reduction, type StatsInput, parse, statsSchema } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { label } from "../data/vocabulary.ts";
import { addDays, bucketStart, diffDays } from "../time.ts";

interface Contribution {
  day: string;
  value: number;
  low: number;
  high: number;
  assumed: boolean;
  estimated: boolean;
}
interface Figure {
  value: number | null;
  /** Present only when some of the values are ranges. */
  low?: number;
  high?: number;
  /** The share of a sum that rests on silence, not on something the person said. */
  assumed?: number;
  /** Some of it was guessed, not measured. */
  estimated?: true;
  days: number;
}
export interface StatsResult extends Figure {
  measure: string;
  unit: string;
  from: string | null;
  to: string;
  buckets: ({ start: string } & Figure)[];
  trend_per_week: number | null;
  days_assumed: number;
  /** Days with data not marked complete. A sum still counts them, so it is too low; other figures leave them out. */
  days_incomplete: number;
  incomplete_counted: boolean;
  /** What was going on in their life meanwhile. */
  events: Pick<LifeEvent, "title" | "start" | "end">[];
  /** Days of the period without any usable data. */
  days_unknown: number | null;
}

const round = (n: number) => Math.round(n * 100) / 100;

function reduce(values: number[], how: Reduction): number {
  switch (how) {
    case "sum":
      return values.reduce((a, b) => a + b, 0);
    case "mean":
      return values.reduce((a, b) => a + b, 0) / values.length;
    case "min":
      return values.reduce((a, b) => Math.min(a, b));
    case "max":
      return values.reduce((a, b) => Math.max(a, b));
    case "last":
      return values.at(-1)!;
  }
}

const combine = (items: Pick<Contribution, "value" | "low" | "high" | "estimated">[], how: Reduction) => ({
  value: reduce(items.map((c) => c.value), how),
  low: reduce(items.map((c) => c.low), how),
  high: reduce(items.map((c) => c.high), how),
  estimated: how === "last" ? items.at(-1)!.estimated : items.some((c) => c.estimated),
});

async function contributions(store: Store, id: string, from: string, to: string, type?: string, checked = false): Promise<Contribution[]> {
  return (await store.figures(id, from))
    .filter((r) => r.day <= to && (type === undefined || r.type === type) && !(checked && r.guessed))
    .map(({ day, value, low, high, assumed, estimated }) => ({ day, value, low: low ?? value, high: high ?? value, assumed, estimated }));
}

interface Asked {
  agg: Reduction;
  by?: Bucket;
  from?: string | undefined;
  to?: string | undefined;
  /** Only what this type of activity gave. */
  type?: string | undefined;
  /** What a source recognised by itself does not count until someone confirms it. */
  checked?: boolean;
}

/** What the coach asks, by the names of things. */
export async function stats(store: Store, input: StatsInput): Promise<StatsResult> {
  const { measure, of, agg, ...q } = parse(statsSchema, input);
  const found = await store.findMeasure(measure, of);
  return figure(store, found, { ...q, agg: agg ?? found.daily });
}

export async function figure(store: Store, measure: MeasureRow, { agg, by = "total", from: since, to: until, type, checked = false }: Asked): Promise<StatsResult> {
  const to = until ?? (await store.today());
  const all = await contributions(store, measure.id, since ?? "0000-01-01", to, type, checked);

  const byDay = Map.groupBy(all, (c) => c.day);
  const from = since ?? all[0]?.day ?? null;
  let incomplete = 0;
  const counted = agg === "sum";
  if (measure.area === "food" && from) {
    const coverage = await store.coverage(from, to);
    for (const day of [...byDay.keys()])
      if (coverage.get(day) !== "complete") {
        if (!counted) byDay.delete(day);
        incomplete++;
      }
  }

  const days = [...byDay].map(([day, items]) => ({
    day,
    ...combine(items, measure.daily),
    assumed: items.some((c) => c.assumed),
    assumedSum: items.filter((c) => c.assumed).reduce((a, c) => a + c.value, 0),
  }));
  const summed = agg === "sum" && measure.daily === "sum";
  const sumUp = (group: typeof days): Figure => {
    if (!group.length) return { value: null, days: 0 };
    const total = combine(group, agg);
    return {
      value: round(total.value),
      ...(total.low !== total.value || total.high !== total.value ? { low: round(total.low), high: round(total.high) } : {}),
      ...(summed ? { assumed: round(group.reduce((a, d) => a + d.assumedSum, 0)) } : {}),
      ...(total.estimated ? { estimated: true as const } : {}),
      days: group.length,
    };
  };

  const during = by === "total" || !from ? [] : (await store.events()).filter((e) => !e.feeling && e.start <= to && (e.end ?? to) >= from);
  return {
    measure: label(measure),
    unit: measure.unit,
    from,
    to,
    ...sumUp(days),
    buckets: by === "total" ? [] : [...Map.groupBy(days, (d) => bucketStart(d.day, by))].map(([s, g]) => ({ start: s, ...sumUp(g) })),
    trend_per_week: trend(days),
    days_assumed: days.filter((d) => d.assumed).length,
    days_incomplete: incomplete,
    incomplete_counted: counted,
    events: during.map(({ title, start, end }) => ({ title, start, end })),
    days_unknown: from ? diffDays(from, to) + 1 - days.length - (counted ? 0 : incomplete) : null,
  };
}

/** The least-squares line through the points: its slope, and where it stands at any x. */
export function lineThrough(xs: number[], ys: number[]): { slope: number; at: (x: number) => number } {
  const [mx, my] = [reduce(xs, "mean"), reduce(ys, "mean")];
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i]! - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  return { slope, at: (x) => my + slope * (x - mx) };
}

/** What it gains or loses in a week. */
function trend(days: { day: string; value: number }[]): number | null {
  return days.length < 3 ? null : round(7 * lineThrough(days.map((d) => diffDays(days[0]!.day, d.day)), days.map((d) => d.value)).slope);
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/** How far `currentValue` looks for the latest day of a measure. */
export const LOOKS_BACK = 364;

/** Where a measure is, or was at the end of a day, said the way its target is: by week or month, the best of late, or the latest days. */
export async function currentValue(store: Store, m: MeasureRow, per: Target["per"], { checked = false, on }: { checked?: boolean; on?: string } = {}): Promise<number | null> {
  const day = on ?? (await store.today());
  if (per) {
    const total = await figure(store, m, { to: day, agg: m.daily === "sum" && per !== "day" ? "sum" : "mean", from: addDays(day, -27) });
    return total.value === null ? null : m.daily === "sum" && per !== "day" ? tenth(per === "week" ? total.value / 4 : (total.value / 28) * 30.4) : tenth(total.value);
  }
  if (m.daily === "sum" || m.daily === "max" || m.daily === "min")
    return (await figure(store, m, { to: day, agg: m.daily === "min" ? "min" : "max", from: addDays(day, -89), checked })).value;
  const last = (await figure(store, m, { to: day, agg: "last", by: "day", from: addDays(day, -LOOKS_BACK), checked })).buckets.at(-1)?.start;
  return last ? (await figure(store, m, { agg: "mean", from: addDays(last, -6), to: last, checked })).value : null;
}

/** Where it was when they agreed on a target. */
export const startOf = (store: Store, { measure, per, start_day }: Target) => currentValue(store, measure, per, { on: start_day });
