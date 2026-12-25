import { type ShownView, views } from "./page.ts";
import { HEALTH, OF_THE_BODY, discretion } from "./profile.ts";
import { type Store, watchKey } from "./store.ts";
import { addDays } from "./time.ts";
import { type Trend, period, trends } from "./trends.ts";

export interface Evolution {
  /** Every type of activity ever done, and whether there is anything about health. */
  types: { type: string; count: number }[];
  health: boolean;
  /** Over the period. Null for health, which has no session. */
  totals: { sessions: number; per_week: number } | null;
  /** The figures the coach chose, first and only when nothing is filtered. */
  views: ShownView[];
  trends: Trend[];
}

/** Each figure has one place: health, the only activity that gives it, or what they have in common. */
export async function evolution(store: Store, { days, type, health }: { days?: string | undefined; type?: string | undefined; health?: string | undefined }): Promise<Evolution> {
  const today = await store.today();
  const { quiet } = discretion(await store.person(), today);
  const known = await store.measures();
  const types = await store.activityTypes();
  const names = new Set(types.map((x) => x.type));
  const isHealth = new Set(known.filter((m) => HEALTH.includes(watchKey(m))).map((m) => m.id));
  const hidden = new Set(quiet ? known.filter((m) => OF_THE_BODY.includes(watchKey(m))).map((m) => m.id) : []);
  const from = addDays(today, 1 - period(days));
  const common = { types, health: [...isHealth].some((id) => !hidden.has(id)) };
  if (health !== undefined) {
    const found = await trends(store, days, { wanted: (m) => isHealth.has(m.id) && !hidden.has(m.id) });
    return { ...common, totals: null, views: [], trends: found.sort((a, b) => HEALTH.indexOf(a.key) - HEALTH.indexOf(b.key)) };
  }
  if (type !== undefined) return { ...common, totals: await store.totals(from, type), views: [], trends: await trends(store, days, { type, wanted: (m) => !isHealth.has(m.id) }) };
  const homes = await store.homes();
  const chosen = await views(store, true);
  const shown = new Set(chosen.flatMap((v) => ("stats" in v ? [v.stats.measure] : [])));
  const elsewhere = (id: number) => names.size > 1 && names.has(homes.get(id) ?? "");
  return {
    ...common,
    totals: names.size ? await store.totals(from) : null,
    views: chosen,
    trends: await trends(store, days, {
      wanted: (m) => !isHealth.has(m.id) && !hidden.has(m.id) && !elsewhere(m.id) && !shown.has(m.subject ? `${m.name} / ${m.subject}` : m.name),
    }),
  };
}
