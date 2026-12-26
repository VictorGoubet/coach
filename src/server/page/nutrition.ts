import { LANGUAGES, LANGUAGE_CODES } from "../../languages/index.ts";
import type { Carded, Doc, MeasureRow, Planned } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { isMeal, normal, watchKey } from "../data/vocabulary.ts";
import { type Burned, burnedBy } from "../progress/energy.ts";
import { discretion } from "../progress/profile.ts";
import { LOOKS_BACK, currentValue, named, stats } from "../progress/stats.ts";
import { addDays } from "../time.ts";

const DOMAIN = "nutrition";
const DAYS = 28;
const WEEK = 7;
const NUTRIENTS = ["calories", "protein", "carbs", "fat", "fibre"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];

/** Share of the energy, then kcal in a gram. EFSA, 2010. */
const SHARES = { carbs: [0.45, 0.6, 4], fat: [0.2, 0.35, 9] } as const;
/** Grams a day, EFSA, 2010. */
const FIBRE = 25;
/** Grams per kilo, for someone who trains: see `knowledge/`. */
const PROTEIN = 1.4;
/** These are estimates: nobody is out of a range by a hair. */
const SLACK = 0.1;
/** A weight that close to its target is there. */
const CLOSE = 0.01;
/** Of the calories agreed on. */
const TOO_LITTLE = 0.75;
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
  /** What they agreed on for a day. One figure of calories is a point to stay near, never a floor. */
  target: Range | null;
  /** The target, or what is usually advised for what they eat and weigh. */
  usual: Range | null;
  /** Where a day is on the good side, for what they want. Null when nothing was agreed, nor is advised. */
  fine: Range | null;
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
  /** Figures to reach are not for them. */
  quiet: boolean;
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

type Side = "less" | "more" | "same";

/** Whether they want to weigh less, more or the same: what they agreed on for their body, otherwise what they eat next to what they burn. */
async function sideWanted(store: Store, measures: MeasureRow[], { min, max }: Range, burned: number | null): Promise<Side> {
  const goals = (await store.person()).goals.flatMap((g) => g.measures);
  const targets = (await store.targets()).filter((x) => x.per === null);
  for (const id of new Set([...goals.map((x) => x.id), ...targets.map((x) => x.measure.id)])) {
    const measure = measures.find((m) => m.id === id);
    if (!measure || !["weight", "body_fat"].includes(watchKey(measure) ?? "")) continue;
    const target = targets.find((x) => x.measure.id === id);
    const now = target && (await currentValue(store, measure, null));
    if (target && typeof now === "number") return now > (target.max ?? target.value) * (1 + CLOSE) ? "less" : now < target.value * (1 - CLOSE) ? "more" : "same";
    const better = goals.find((x) => x.id === id)?.better;
    if (better) return better === "down" ? "less" : "more";
  }
  const aim = (min + (max ?? min)) / 2;
  return burned === null || Math.abs(aim - burned) < SLACK * burned ? "same" : aim < burned ? "less" : "more";
}

/** Under the calories agreed on is good for who wants to lose, never without end: too little is no progress. */
function fineOf(key: Nutrient | null, { min, max }: Range, side: Side): Range {
  if (key === "protein" || key === "fibre") return { min, max: null };
  if (key === "calories" && side === "less") return { min: min * TOO_LITTLE, max };
  if (key === "calories" && side === "more") return { min, max: null };
  return { min: min * (1 - SLACK), max: max && max * (1 + SLACK) };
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
  const spending = measures.filter((m) => ["energy", "activity_energy"].includes(watchKey(m) ?? ""));
  await store.gather([...ours, ...spending, ...(scale ? [scale] : [])].map((m) => m.id), addDays(today, -LOOKS_BACK));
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
      fine: null,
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
  const aimed = calories?.target ? (calories.target.min + (calories.target.max ?? calories.target.min)) / 2 : null;
  const usual = (f: Eaten, days: string[]) => (quiet ? null : (f.target ?? usualOf(f.key, average(calories, days) ?? aimed, weight)));
  const balance = (days: string[]): Balance | null => {
    const checked = figures.flatMap((f) => {
      const [value, wanted] = [average(f, days), usual(f, days)];
      return f.key && f.key !== "calories" && value !== null && wanted ? [{ name: f.measure.name, unit: f.measure.unit, value, usual: wanted }] : [];
    });
    if (checked.length < FEWEST) return null;
    const off = checked.filter((x) => x.value < x.usual.min * (1 - SLACK) || x.value > (x.usual.max ?? Infinity) * (1 + SLACK));
    return { good: checked.length - off.length, known: checked.length, off };
  };
  const burned = await burnedBy(store, measures, from, today);
  const spent = [...burned.values()].map((b) => (b.low + b.high) / 2);
  const side = calories?.target ? await sideWanted(store, measures, calories.target, spent.length ? mean(spent) : null) : "same";
  for (const f of figures) {
    f.usual = usual(f, all);
    f.fine = f.usual && fineOf(f.key, f.usual, side);
  }

  const photos = Map.groupBy(await store.photos(), (p) => p.entry_id);
  const meals = (await store.withCards((await store.entries(from, today)).filter((e) => isMeal(e) || e.measures.some((m) => ids.has(m.measure_id)))))
    .map((e) => ({ ...e, photos: (photos.get(e.id) ?? []).map((p) => p.id) }));
  const planned = (await store.planned(from, today)).filter((p) => isMeal(p) && p.state !== "cancelled" && !meals.some((e) => e.planned_id === p.id));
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
    quiet,
  };
}
