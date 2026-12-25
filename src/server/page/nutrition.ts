import { LANGUAGES, LANGUAGE_CODES } from "../../languages/index.ts";
import type { Carded, Doc, MeasureRow, Planned } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { normal, watchKey } from "../data/vocabulary.ts";
import { type Burned, burnedBy } from "../progress/energy.ts";
import { discretion } from "../progress/profile.ts";
import { currentValue, named, stats } from "../progress/stats.ts";
import { addDays } from "../time.ts";

const DOMAIN = "nutrition";
const DAYS = 28;
const WEEK = 7;
const NUTRIENTS = ["calories", "protein", "carbs", "fat", "fibre"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];
const MEALS = LANGUAGE_CODES.map((l) => normal(LANGUAGES[l].nutrition.meal));

/** Share of the energy, then kcal in a gram. EFSA, 2010. */
const SHARES = { carbs: [0.45, 0.6, 4], fat: [0.2, 0.35, 9] } as const;
/** Grams a day, EFSA, 2010. */
const FIBRE = 25;
/** Grams per kilo, for someone who trains: see `knowledge/`. */
const PROTEIN = 1.4;
/** These are estimates: nobody is out of a range by a hair. */
const SLACK = 0.1;
/** Under this many known, a balance says nothing. */
const FEWEST = 3;

interface Amount {
  value: number;
  low: number;
  high: number;
}
/** No maximum when more does no harm. */
export interface Range {
  min: number;
  max: number | null;
}
export interface Eaten {
  measure: Pick<MeasureRow, "id" | "name" | "subject" | "unit">;
  key: Nutrient | null;
  /** What they agreed on for a day. */
  /** One figure of calories is a point to stay near, never a floor. */
  target: Range | null;
  /** The target, or what is usually advised for what they eat and weigh. */
  usual: Range | null;
  /** A day nobody spoke of is not there: unknown, never zero. */
  days: Record<string, Amount>;
}
export interface Balance {
  good: number;
  known: number;
  off: { name: string; unit: string; value: number; usual: Range }[];
}
export interface NutritionDay {
  day: string;
  complete: boolean;
  meals: (Carded & { photos: number[] })[];
  planned: Planned[];
  burned: Burned | null;
  /** Of a complete day only. */
  balance: Balance | null;
}
export interface Nutrition {
  today: string;
  days: NutritionDay[];
  figures: Eaten[];
  /** Over the complete days of the last seven. */
  week: Balance | null;
  plan: Doc | null;
}

const mean = (values: number[]) => values.reduce((a, x) => a + x, 0) / values.length;

const nutrientOf = (m: MeasureRow): Nutrient | null => {
  const names = [m.name, ...m.aliases].map(normal);
  return NUTRIENTS.find((key) => LANGUAGE_CODES.some((l) => LANGUAGES[l].nutrition.names[key].some((n) => names.includes(normal(n))))) ?? null;
};

/** What is usually advised for a day of that many kcal. */
function usualOf(key: Nutrient | null, calories: number | null, weight: number | null): Range | null {
  if (key === "fibre") return { min: FIBRE, max: null };
  if (key === "protein") return weight === null ? null : { min: PROTEIN * weight, max: null };
  if ((key !== "carbs" && key !== "fat") || !calories) return null;
  const [low, high, kcal] = SHARES[key];
  return { min: (low * calories) / kcal, max: (high * calories) / kcal };
}

export async function nutrition(store: Store): Promise<Nutrition> {
  const today = await store.today();
  const from = addDays(today, 1 - DAYS);
  const all = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const measures = await store.measures();
  const ours = measures.filter((m) => m.domain && normal(m.domain) === DOMAIN);
  const ids = new Set(ours.map((m) => m.id));
  const coverage = await store.coverage(DOMAIN, from, today);
  const whole = (day: string) => coverage.get(day) === "complete";
  const { quiet } = discretion(await store.person(), today);
  const targets = quiet ? [] : (await store.targets()).filter((x) => x.per === "day");
  const scale = measures.find((m) => watchKey(m) === "weight" && m.unit === "kg");
  const weight = scale ? await currentValue(store, scale, null) : null;

  const figures: Eaten[] = [];
  for (const m of ours) {
    const { buckets } = await stats(store, { ...named(m), agg: "sum", by: "day", from });
    const wanted = targets.find((x) => x.measure.id === m.id);
    if (!buckets.length && !wanted) continue;
    figures.push({
      measure: { id: m.id, name: m.name, subject: m.subject, unit: m.unit },
      key: nutrientOf(m),
      target: wanted ? { min: wanted.value, max: wanted.max ?? (nutrientOf(m) === "calories" ? wanted.value : null) } : null,
      usual: null,
      days: Object.fromEntries(buckets.flatMap((b) => (b.value === null ? [] : [[b.start, { value: b.value, low: b.low ?? b.value, high: b.high ?? b.value }]]))),
    });
  }
  const order = (x: Eaten) => (x.key ? NUTRIENTS.indexOf(x.key) : NUTRIENTS.length);
  figures.sort((a, b) => order(a) - order(b));

  const average = (figure: Eaten | undefined, days: string[]) => {
    const known = days.flatMap((d) => (whole(d) && figure?.days[d] ? [figure.days[d].value] : []));
    return known.length ? mean(known) : null;
  };
  const calories = figures.find((f) => f.key === "calories");
  const usual = (f: Eaten, days: string[]) => (quiet ? null : (f.target ?? usualOf(f.key, average(calories, days), weight)));
  const balance = (days: string[]): Balance | null => {
    const checked = figures.flatMap((f) => {
      const [value, wanted] = [average(f, days), usual(f, days)];
      return f.key && f.key !== "calories" && value !== null && wanted ? [{ name: f.measure.name, unit: f.measure.unit, value, usual: wanted }] : [];
    });
    if (checked.length < FEWEST) return null;
    const off = checked.filter((x) => x.value < x.usual.min * (1 - SLACK) || x.value > (x.usual.max ?? Infinity) * (1 + SLACK));
    return { good: checked.length - off.length, known: checked.length, off };
  };
  for (const f of figures) f.usual = usual(f, all);

  const burned = await burnedBy(store, measures, from, today);
  const photos = Map.groupBy(await store.photos(), (p) => p.entry_id);
  const meals = (await store.withCards((await store.entries(from, today)).filter((e) => MEALS.includes(normal(e.type)) || e.measures.some((m) => ids.has(m.measure_id)))))
    .map((e) => ({ ...e, photos: (photos.get(e.id) ?? []).map((p) => p.id) }));
  const planned = (await store.planned(from, today)).filter((p) => p.silence === "unknown" && p.state !== "cancelled" && !meals.some((e) => e.planned_id === p.id));
  return {
    today,
    days: all.map((day) => ({
      day,
      complete: whole(day),
      meals: meals.filter((e) => e.day === day).toReversed().toSorted((a, b) => (a.time ?? "99").localeCompare(b.time ?? "99")),
      planned: planned.filter((p) => p.start === day && p.end === day),
      burned: burned.get(day) ?? null,
      balance: balance([day]),
    })),
    figures,
    week: balance(all.slice(-WEEK)),
    plan: (await store.documents({ activeOnly: true })).findLast((d) => d.kind.toLowerCase() === DOMAIN) ?? null,
  };
}
