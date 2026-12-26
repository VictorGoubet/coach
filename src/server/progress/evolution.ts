import type { Doc } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { isNote, label, normal, ofTheTape, watchKey } from "../data/vocabulary.ts";
import { type ShownView, views } from "../page/views.ts";
import { addDays, bucketStart, weekStart } from "../time.ts";
import { lookBacks } from "./lookback.ts";
import { HEALTH, OF_THE_BODY, discretion } from "./profile.ts";
import { type Trend, period, trends } from "./trends.ts";

export interface Evolution {
  /** Every type of activity ever done, and whether there is anything about health. */
  types: { type: string; count: number }[];
  health: boolean;
  /** Over the period. Null for health, which has no session. */
  totals: { sessions: number; per_week: number } | null;
  /** What the coach says of the period, and whether it still has to. Only when nothing is filtered. */
  look_back: { doc: Doc | null; due: boolean } | null;
  /** The figures the coach chose, first and only when nothing is filtered. */
  views: ShownView[];
  trends: Trend[];
  /** Sessions week by week, or month by month over a long time: what was planned, and what was done. */
  plan: Plan | null;
}
export interface Plan {
  by: "week" | "month";
  points: { start: string; planned: number; done: number; supposed: number }[];
}

/** Below this, a line shows nothing. */
const FEWEST_POINTS = 3;

/** What was on hold was expected by nobody. A session cancelled for another the same week counts once. */
async function planAndDone(store: Store, from: string, days: number): Promise<Plan | null> {
  const today = await store.today();
  const by = days > 365 ? "month" : "week";
  const first = bucketStart(from, by);
  const items = (await store.planned(first, today)).filter((p) => p.end >= first && !isNote(p) && (p.end < today || p.state === "confirmed") && p.state !== "paused" && (p.silence === "done" || (p.silence === "optional" && p.state === "confirmed")));
  const points = [...Map.groupBy(items, (p) => bucketStart(p.end, by))].map(([start, found]) => {
    const live = found.filter((p) => p.state !== "cancelled");
    const lost = found.filter((p) => p.state === "cancelled" && !live.some((x) => normal(x.title) === normal(p.title) && weekStart(x.end) === weekStart(p.end)));
    const supposed = live.filter((p) => p.state === "supposed").length;
    return { start, planned: live.length + lost.length, done: supposed + live.filter((p) => p.state === "confirmed").length, supposed };
  });
  return points.length < FEWEST_POINTS ? null : { by, points: points.sort((a, b) => a.start.localeCompare(b.start)) };
}

/** Each figure has one place: health, the only activity that gives it, or what they have in common. */
export async function evolution(store: Store, { days, type, health }: { days?: string | undefined; type?: string | undefined; health?: string | undefined }): Promise<Evolution> {
  const today = await store.today();
  const { quiet } = discretion(await store.person(), today);
  const known = await store.measures();
  const types = await store.activityTypes();
  const names = new Set(types.map((x) => x.type));
  const isHealth = new Set(known.filter((m) => HEALTH.includes(watchKey(m)) || ofTheTape(m)).map((m) => m.id));
  const hidden = new Set(known.filter((m) => ofTheTape(m) || (quiet && OF_THE_BODY.includes(watchKey(m)))).map((m) => m.id));
  const from = addDays(today, 1 - period(days));
  const common = { types, health: [...isHealth].some((id) => !hidden.has(id)) };
  if (health !== undefined) {
    const found = await trends(store, days, { wanted: (m) => isHealth.has(m.id) && !hidden.has(m.id) });
    return { ...common, totals: null, look_back: null, views: [], plan: null, trends: found.sort((a, b) => HEALTH.indexOf(a.key) - HEALTH.indexOf(b.key)) };
  }
  if (type !== undefined) return { ...common, totals: await store.totals(from, type), look_back: null, views: [], plan: null, trends: await trends(store, days, { type, wanted: (m) => !isHealth.has(m.id) && !hidden.has(m.id) }) };
  const homes = await store.homes();
  const chosen = await views(store, true, period(days));
  const { doc, due } = (await lookBacks(store)).find((x) => x.days === period(days))!;
  const shown = new Set(chosen.flatMap((v) => ("stats" in v ? [v.stats.measure] : [])));
  const elsewhere = (id: number) => names.size > 1 && names.has(homes.get(id) ?? "");
  return {
    ...common,
    totals: names.size ? await store.totals(from) : null,
    look_back: { doc, due },
    views: chosen,
    plan: await planAndDone(store, from, period(days)),
    trends: await trends(store, days, {
      wanted: (m) => !isHealth.has(m.id) && !hidden.has(m.id) && !elsewhere(m.id) && !shown.has(label(m)),
    }),
  };
}
