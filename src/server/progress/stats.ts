import type { LifeEvent, MeasureRow, Target } from "../data/model.ts";
import { type Reduction, type StatsInput, parse, statsSchema } from "../data/schemas.ts";
import { type Store, COUNTS } from "../data/store.ts";
import { label, ofTheTape } from "../data/vocabulary.ts";
import { addDays, bucketStart, diffDays } from "../time.ts";

interface Contribution {
  day: string;
  value: number;
  low: number;
  high: number;
  supposed: boolean;
  estimated: boolean;
}
interface Figure {
  value: number | null;
  /** Present only when some of the values are ranges. */
  low?: number;
  high?: number;
  /** The share of a sum that rests on silence, not on something the person said. */
  supposed?: number;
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
  days_supposed: number;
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

async function contributions(store: Store, measureId: number, from: string, to: string, type?: string, checked = false): Promise<Contribution[]> {
  type Row = { day: string; value: number; low: number | null; high: number | null; estimated?: boolean };
  const told = await store.db.all<Row>(
    `SELECT e.day, v.value, v.low, v.high, e.estimated OR coalesce(v.guessed, false) AS estimated FROM measure_value v JOIN entry e ON e.id = v.entry_id
     WHERE v.measure_id = ? AND ${COUNTS} AND ${await store.trusted()} AND e.day BETWEEN ? AND ? ${type === undefined ? "" : "AND e.type = ?"} ${checked ? "AND NOT coalesce(v.guessed, false)" : ""} ORDER BY e.day, e.time NULLS FIRST, e.id, v.id`,
    measureId, from, to, ...(type === undefined ? [] : [type]),
  );
  const contribution = (r: Row, supposed: boolean): Contribution => ({
    day: r.day, value: r.value, low: r.low ?? r.value, high: r.high ?? r.value, supposed, estimated: r.estimated ?? false,
  });
  const found = told.map((r) => contribution(r, false));
  const today = await store.today();
  // "Done, legs were heavy" says nothing of the distance: the planned one fills the gap.
  for (const p of await store.plannedWith(measureId, from, to)) {
    if ((p.state !== "confirmed" && p.state !== "supposed") || (type !== undefined && p.type !== type)) continue;
    const day = p.told_on ?? (p.start <= today && today < p.end ? today : p.end);
    for (const v of p.measures)
      if (v.measure_id === measureId) found.push(contribution({ ...v, day }, p.state === "supposed" || p.told_on !== null));
  }
  return found.filter((c) => c.day >= from && c.day <= to).sort((a, b) => a.day.localeCompare(b.day));
}

/** With `checked`, what a source recognised by itself does not count until someone confirms it. */
export async function stats(store: Store, input: StatsInput, checked = false): Promise<StatsResult> {
  const q = parse(statsSchema, input);
  const measure = await store.findMeasure(q.name, q.subject);
  const to = q.to ?? (await store.today());
  const all = await contributions(store, measure.id, q.from ?? "0000-01-01", to, q.type, checked);

  const byDay = Map.groupBy(all, (c) => c.day);
  const from = q.from ?? all[0]?.day ?? null;
  let incomplete = 0;
  const counted = q.agg === "sum";
  if (measure.domain && !ofTheTape(measure) && from) {
    const coverage = await store.coverage(measure.domain, from, to);
    for (const day of [...byDay.keys()])
      if (coverage.get(day) !== "complete") {
        if (!counted) byDay.delete(day);
        incomplete++;
      }
  }

  const days = [...byDay].map(([day, items]) => ({
    day,
    ...combine(items, measure.daily),
    supposed: items.some((c) => c.supposed),
    supposedSum: items.filter((c) => c.supposed).reduce((a, c) => a + c.value, 0),
  }));
  const summed = q.agg === "sum" && measure.daily === "sum";
  const figure = (group: typeof days): Figure => {
    if (!group.length) return { value: null, days: 0 };
    const total = combine(group, q.agg);
    return {
      value: round(total.value),
      ...(total.low !== total.value || total.high !== total.value ? { low: round(total.low), high: round(total.high) } : {}),
      ...(summed ? { supposed: round(group.reduce((a, d) => a + d.supposedSum, 0)) } : {}),
      ...(total.estimated ? { estimated: true as const } : {}),
      days: group.length,
    };
  };

  const during = q.by === "total" || !from ? [] : (await store.events()).filter((e) => !e.feeling && e.start <= to && (e.end ?? to) >= from);
  return {
    measure: label(measure),
    unit: measure.unit,
    from,
    to,
    ...figure(days),
    buckets: q.by === "total" ? [] : [...Map.groupBy(days, (d) => bucketStart(d.day, q.by))].map(([s, g]) => ({ start: s, ...figure(g) })),
    trend_per_week: trend(days),
    days_supposed: days.filter((d) => d.supposed).length,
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

/** How `stats` is asked for a measure. */
export const named = (m: MeasureRow) => ({ name: m.name, ...(m.subject === null ? {} : { subject: m.subject }) });

/** Where a measure is now, said the way its target is: by week or month, the best of late, or the latest days. */
export async function currentValue(store: Store, m: MeasureRow, per: Target["per"], checked = false): Promise<number | null> {
  const today = await store.today();
  if (per) {
    const total = await stats(store, { ...named(m), agg: m.daily === "sum" && per !== "day" ? "sum" : "mean", from: addDays(today, -27) });
    return total.value === null ? null : m.daily === "sum" && per !== "day" ? tenth(per === "week" ? total.value / 4 : (total.value / 28) * 30.4) : tenth(total.value);
  }
  if (m.daily === "sum" || m.daily === "max" || m.daily === "min")
    return (await stats(store, { ...named(m), agg: m.daily === "min" ? "min" : "max", from: addDays(today, -89) }, checked)).value;
  const last = (await stats(store, { ...named(m), agg: "last", by: "day", from: addDays(today, -364) }, checked)).buckets.at(-1)?.start;
  return last ? (await stats(store, { ...named(m), agg: "mean", from: addDays(last, -6), to: last }, checked)).value : null;
}
