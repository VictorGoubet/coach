import { LANGUAGES, LANGUAGE_CODES } from "../../languages/index.ts";
import type { Carded, Doc, MeasureRow, Planned } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { normal } from "../data/vocabulary.ts";
import { type ShownDish, shownDishes } from "../memory/dishes.ts";
import { type Energy, energyOf } from "../progress/energy.ts";
import { discretion } from "../progress/profile.ts";
import { type StatsResult, named, stats } from "../progress/stats.ts";
import { addDays } from "../time.ts";

const DOMAIN = "nutrition";
const DAYS = 28;
const STRIP = 7;
const MEALS = LANGUAGE_CODES.map((l) => normal(LANGUAGES[l].nutrition.meal));

interface Amount {
  value: number;
  low: number;
  high: number;
}
export interface Eaten {
  measure: Pick<MeasureRow, "id" | "name" | "subject" | "unit">;
  /** What they agreed on for a day. */
  target: { value: number; max: number | null } | null;
  /** Day by day. A day nobody spoke of is not there: unknown, never zero. */
  stats: StatsResult;
  /** Over the days told in full only. */
  average: (Amount & { days: number }) | null;
}
export interface Nutrition {
  today: string;
  days: { day: string; complete: boolean; meals: (Carded & { photos: number[] })[]; planned: Planned[] }[];
  figures: Eaten[];
  dishes: ShownDish[];
  energy: Energy | null;
  plan: Doc | null;
}

const mean = (values: number[]) => Math.round((values.reduce((a, x) => a + x, 0) / values.length) * 10) / 10;

export async function nutrition(store: Store): Promise<Nutrition> {
  const today = await store.today();
  const [from, monday] = [addDays(today, 1 - DAYS), addDays(today, 1 - STRIP)];
  const measures = await store.measures();
  const ours = measures.filter((m) => m.domain && normal(m.domain) === DOMAIN);
  const ids = new Set(ours.map((m) => m.id));
  const coverage = await store.coverage(DOMAIN, from, today);
  const { quiet } = discretion(await store.person(), today);
  const targets = quiet ? [] : (await store.targets()).filter((x) => x.per === "day");

  const figures: Eaten[] = [];
  for (const m of ours) {
    const found = await stats(store, { ...named(m), agg: "sum", by: "day", from });
    const wanted = targets.find((x) => x.measure.id === m.id);
    if (!found.buckets.length && !wanted) continue;
    const whole = found.buckets.filter((b) => coverage.get(b.start) === "complete" && b.value !== null).map((b) => ({ value: b.value!, low: b.low ?? b.value!, high: b.high ?? b.value! }));
    figures.push({
      measure: { id: m.id, name: m.name, subject: m.subject, unit: m.unit },
      target: wanted ? { value: wanted.value, max: wanted.max } : null,
      stats: found,
      average: whole.length ? { value: mean(whole.map((x) => x.value)), low: mean(whole.map((x) => x.low)), high: mean(whole.map((x) => x.high)), days: whole.length } : null,
    });
  }
  const rank = (x: Eaten) => (x.measure.unit === "kcal" ? 0 : x.target ? 1 : 2);

  const photos = Map.groupBy(await store.photos(), (p) => p.entry_id);
  const meals = (await store.withCards((await store.entries(monday, today)).filter((e) => MEALS.includes(normal(e.type)) || e.measures.some((m) => ids.has(m.measure_id)))))
    .map((e) => ({ ...e, photos: (photos.get(e.id) ?? []).map((p) => p.id) }));
  const planned = (await store.planned(monday, today)).filter((p) => p.silence === "unknown" && p.state !== "cancelled" && !meals.some((e) => e.planned_id === p.id));
  return {
    today,
    days: Array.from({ length: STRIP }, (_, i) => addDays(monday, i)).map((day) => ({
      day,
      complete: coverage.get(day) === "complete",
      meals: meals.filter((e) => e.day === day).toReversed().toSorted((a, b) => (a.time ?? "99").localeCompare(b.time ?? "99")),
      planned: planned.filter((p) => p.start === day && p.end === day),
    })),
    figures: figures.toSorted((a, b) => rank(a) - rank(b)),
    dishes: await shownDishes(store),
    energy: await energyOf(store, measures),
    plan: (await store.documents({ activeOnly: true })).findLast((d) => d.kind.toLowerCase() === DOMAIN) ?? null,
  };
}
