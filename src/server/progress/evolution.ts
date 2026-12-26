import type { Doc } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { HEALTH, isNote, ofTheTape, watchKey } from "../data/vocabulary.ts";
import { addDays, bucketStart } from "../time.ts";
import { takesPlace } from "../training/days.ts";
import { lookBacks } from "./lookback.ts";
import { OF_THE_BODY, discretion } from "./profile.ts";
import { type Trend, isFood, period, trends } from "./trends.ts";

export interface Evolution {
  /** Every type of activity ever done. */
  types: { type: string; count: number }[];
  /** Over the period. */
  totals: { sessions: number; per_week: number } | null;
  /** What the coach says of the period, and whether it still has to. Only when nothing is filtered. */
  look_back: { doc: Doc | null; due: boolean } | null;
  trends: Trend[];
  /** Whether they ever told what they eat: without a complete day, there is no average. */
  eats: boolean;
  /** Sessions week by week, or month by month over a long time: what was planned, and what was done. */
  plan: Plan | null;
}
export interface Plan {
  by: "week" | "month";
  points: { start: string; planned: number; done: number; supposed: number }[];
}

/** Below this, a line shows nothing. */
const FEWEST_POINTS = 3;

/** What was taken out of the plan was expected by nobody. */
async function planAndDone(store: Store, from: string, days: number): Promise<Plan | null> {
  const today = await store.today();
  const by = days > 365 ? "month" : "week";
  const first = bucketStart(from, by);
  const items = (await store.planned(first, today)).filter((p) => p.end >= first && !isNote(p) && (p.end < today || p.state === "confirmed") && takesPlace(p) && (p.silence === "done" || (p.silence === "optional" && p.state === "confirmed")));
  const points = [...Map.groupBy(items, (p) => bucketStart(p.end, by))].map(([start, found]) => {
    const supposed = found.filter((p) => p.state === "supposed").length;
    return { start, planned: found.length, done: supposed + found.filter((p) => p.state === "confirmed").length, supposed };
  });
  return points.length < FEWEST_POINTS ? null : { by, points: points.sort((a, b) => a.start.localeCompare(b.start)) };
}

/** Every figure of the period, whatever it is about, or those of one type of activity. */
export async function evolution(store: Store, { days, type }: { days?: string | undefined; type?: string | undefined }): Promise<Evolution> {
  const today = await store.today();
  const { quiet } = discretion(await store.person(), today);
  const known = await store.measures();
  const types = await store.activityTypes();
  const hidden = new Set(known.filter((m) => ofTheTape(m) || (quiet && OF_THE_BODY.includes(watchKey(m)))).map((m) => m.id));
  const from = addDays(today, 1 - period(days));
  const all = await trends(store, days, { type, wanted: (m) => !hidden.has(m.id) });
  if (type !== undefined) return { types, totals: await store.totals(from, type), look_back: null, plan: null, eats: false, trends: all.filter((x) => !HEALTH.includes(x.key)) };
  const { doc, due } = (await lookBacks(store)).find((x) => x.days === period(days))!;
  const place = (x: Trend) => (x.field === "health" && x.key ? HEALTH.indexOf(x.key) : HEALTH.length);
  return {
    types,
    totals: types.length ? await store.totals(from) : null,
    look_back: { doc, due },
    plan: await planAndDone(store, from, period(days)),
    eats: known.some(isFood),
    trends: all.sort((a, b) => place(a) - place(b)),
  };
}
