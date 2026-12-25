import type { WatchKey } from "../languages/index.ts";
import { LEAN_INDEX, activityScore, fatFromBmi, fatFromTape, fatScore, healthyFat, heartScore, leanScore, sleepScore, vo2Percentile } from "./norms.ts";
import { stats } from "./stats.ts";
import { type Doc, type MeasureRow, type Person, type Store, type Target, watchKey } from "./store.ts";
import { addDays, weekStart } from "./time.ts";
import { type Trend, trends } from "./trends.ts";

export interface Body {
  weight: number;
  fat: number;
  low: number;
  high: number;
  /** What the share of fat rests on, from the surest to the roughest. */
  from: "measured" | "tape" | "coach" | "formula";
  healthy: [number, number];
  bmi: number;
  /** Everything but fat, over height squared, next to the median of the same sex. */
  lean_index: number;
  lean_median: number;
  /** With a tape, in centimetres. */
  waist: number | null;
}
export type AxisKey = "endurance" | "activity" | "regularity" | "composition" | "muscle" | "sleep" | "heart";
export interface Axis {
  key: AxisKey;
  score: number;
  value: number;
  unit: string;
  rough: boolean;
}
export interface Rank {
  /** From 0 to 7: E, D, C, B, A, S, SS, SS+. */
  grade: number;
  score: number;
  /** Points left before the next grade. */
  missing: number | null;
  axes: Axis[];
}
export interface Goal {
  key: WatchKey | null;
  name: string;
  subject: string | null;
  unit: string;
  start: number | null;
  now: number | null;
  value: number;
  max: number | null;
  per: Target["per"];
  /** What this week or month holds so far, when it adds up. */
  so_far: number | null;
  by: string | null;
  /** From 0 to 1, or null when nothing was known at the start, or for a rhythm or a range to keep. */
  progress: number | null;
}
export interface Profile {
  person: Pick<Person, "born" | "sex" | "height" | "shape" | "body">;
  age: number | null;
  minor: boolean;
  missing: ("born" | "sex" | "height" | "weight")[];
  body: Body | null;
  /** The body once the targets of weight and fat are reached. */
  body_goal: { weight: number; fat: number } | null;
  rank: Rank | null;
  goals: Goal[];
  assessment: Doc | null;
}

const GRADES = [0, 20, 35, 50, 65, 78, 88, 95];
/** Below this, a rank would say more about what is missing than about the person. */
const FEWEST_AXES = 3;
export const HEALTH: (WatchKey | null)[] = ["weight", "body_fat", "muscle_mass", "waist", "vo2_max", "resting_heart_rate", "hrv", "sleep", "sleep_score", "body_battery", "stress", "steps", "pushes", "energy"];

/** What says something of the body itself: never shown to a minor, or to someone who turned it off. */
export const OF_THE_BODY: (WatchKey | null)[] = ["weight", "body_fat", "muscle_mass", "waist", "neck", "hips"];

const round = (n: number) => Math.round(n * 10) / 10;

export function ageOn(born: string, today: string): number {
  return Number(today.slice(0, 4)) - Number(born.slice(0, 4)) - (today.slice(5) < born.slice(5) ? 1 : 0);
}

const named = (m: MeasureRow) => ({ name: m.name, ...(m.subject === null ? {} : { subject: m.subject }) });

/** Where a measure is now, said the way its target is: by week or month, the best of late, or the latest days. */
export async function currentValue(store: Store, m: MeasureRow, per: Target["per"]): Promise<number | null> {
  const today = await store.today();
  if (per) {
    const total = await stats(store, { ...named(m), agg: m.daily === "sum" && per !== "day" ? "sum" : "mean", from: addDays(today, -27) });
    return total.value === null ? null : m.daily === "sum" && per !== "day" ? round(per === "week" ? total.value / 4 : (total.value / 28) * 30.4) : round(total.value);
  }
  if (m.daily === "sum" || m.daily === "max" || m.daily === "min")
    return (await stats(store, { ...named(m), agg: m.daily === "min" ? "min" : "max", from: addDays(today, -89) })).value;
  const last = (await stats(store, { ...named(m), agg: "last", by: "day", from: addDays(today, -364) })).buckets.at(-1)?.start;
  return last ? (await stats(store, { ...named(m), agg: "mean", from: addDays(last, -6), to: last })).value : null;
}

async function goals(store: Store): Promise<Goal[]> {
  const found: Goal[] = [];
  const today = await store.today();
  for (const { measure: m, value, max, per, by, start_value: start } of await store.targets()) {
    const now = await currentValue(store, m, per);
    const since = per === "week" ? weekStart(today) : `${today.slice(0, 7)}-01`;
    const so_far = m.daily === "sum" && per && per !== "day" ? ((await stats(store, { ...named(m), agg: "sum", from: since })).value ?? 0) : null;
    const progress = per || max !== null || start === null || now === null ? null : start === value ? 1 : Math.min(1, Math.max(0, (now - start) / (value - start)));
    found.push({ key: watchKey(m), name: m.name, subject: m.subject, unit: m.unit, start, now, value, max, per, so_far, by, progress });
  }
  return found;
}

/** What the coach or a source says of the fat, otherwise what a tape or the weight lets guess. */
async function bodyOf(store: Store, { sex, height }: Person, age: number, measures: Map<WatchKey, MeasureRow>): Promise<Body | null> {
  const now = async (key: WatchKey) => {
    const m = measures.get(key);
    return m ? ((await currentValue(store, m, null)) ?? undefined) : undefined;
  };
  const weight = await now("weight");
  if (!sex || !height || weight === undefined) return null;
  const bmi = weight / (height / 100) ** 2;
  const told = measures.get("body_fat");
  const row = told?.unit === "%" ? await store.latestValue(told.id) : undefined;
  const waist = await now("waist");
  const tape = fatFromTape({ waist, neck: await now("neck"), hips: await now("hips") }, height, sex);
  const [fat, margin, from] = row
    ? row.estimated ? [row.value, 5, "coach" as const] : [row.value, 2, "measured" as const]
    : tape !== null ? [tape, 3.5, "tape" as const] : [fatFromBmi(bmi, age, sex), 4, "formula" as const];
  const kept = Math.min(60, Math.max(3, fat));
  return {
    weight, fat: round(kept), low: round(row?.low ?? Math.max(3, kept - margin)), high: round(row?.high ?? kept + margin), from, healthy: healthyFat(age, sex),
    bmi: round(bmi), lean_index: round(bmi * (1 - kept / 100)), lean_median: LEAN_INDEX[sex], waist: waist ?? null,
  };
}

async function rankOf(store: Store, sex: Person["sex"], age: number, body: Body | null, measures: Map<WatchKey, MeasureRow>, health: Trend[]): Promise<Rank | null> {
  const today = await store.today();
  const axes: Axis[] = [];
  const add = (key: AxisKey, score: number, value: number, unit: string, rough = false) => axes.push({ key, score: Math.round(score), value: round(value), unit, rough });
  const vo2 = measures.get("vo2_max");
  const oxygen = vo2 && (await currentValue(store, vo2, null));
  if (sex && oxygen) add("endurance", vo2Percentile(oxygen, age, sex), oxygen, vo2!.unit);
  const duration = measures.get("duration");
  const minutes = duration?.unit === "min" ? await currentValue(store, duration, "week") : null;
  if (minutes !== null) add("activity", activityScore(minutes), minutes, "min");
  const first = addDays(weekStart(today), -84);
  const days = await store.activeDays(first, addDays(weekStart(today), -1));
  if (days.length) {
    const full = [...Map.groupBy(days, weekStart).values()].filter((d) => d.length >= 2).length;
    add("regularity", (full / 12) * 100, full, "/12");
  }
  if (body) add("composition", fatScore(body.fat, body.healthy), body.fat, "%", body.from !== "measured");
  // From the weight alone, muscle and fat are the same guess twice.
  if (body && sex && body.from !== "formula") add("muscle", leanScore(body.lean_index, sex), body.lean_index, "kg/m²", body.from !== "measured");
  const recent = (key: WatchKey, least: number) => health.find((h) => h.key === key && h.agg === "mean" && h.days >= least && !h.unreliable);
  const sleep = recent("sleep", 7);
  if (sleep?.unit === "h") add("sleep", sleepScore(sleep.value!), sleep.value!, "h");
  const heart = recent("resting_heart_rate", 7);
  if (heart) add("heart", heartScore(heart.value!), heart.value!, heart.unit);
  if (axes.length < FEWEST_AXES) return null;
  const score = axes.reduce((a, x) => a + x.score, 0) / axes.length;
  const grade = GRADES.findLastIndex((least) => score >= least);
  return { grade, score: Math.round(score), missing: grade + 1 < GRADES.length ? Math.ceil(GRADES[grade + 1]! - score) : null, axes };
}

/** A growing body has other norms, and is nobody's business to grade. Anyone else may turn it off. */
export function discretion({ born, body }: Pick<Person, "born" | "body">, today: string): { minor: boolean; quiet: boolean } {
  const minor = born !== null && ageOn(born, today) < 18;
  return { minor, quiet: minor || !body };
}

/** Where the person wants to go: in words, and as figures. */
export async function goalsOf(store: Store): Promise<{ aim: Doc | null; goals: Goal[] }> {
  const { quiet } = discretion(await store.person(), await store.today());
  const aim = (await store.documents({ activeOnly: true })).filter((d) => d.kind.toLowerCase() === "goal").at(-1) ?? null;
  return { aim, goals: (await goals(store)).filter((g) => !quiet || !OF_THE_BODY.includes(g.key)) };
}

/** Where the person is: their body, their level for their age, and what the coach says of it. */
export async function profile(store: Store): Promise<Profile> {
  const person = await store.person();
  const today = await store.today();
  const { born, sex, height, shape } = person;
  const age = born ? ageOn(born, today) : null;
  const measures = new Map<WatchKey, MeasureRow>();
  for (const m of await store.measures()) {
    const key = watchKey(m);
    if (key && (!measures.has(key) || (m.subject === null && measures.get(key)!.subject !== null))) measures.set(key, m);
  }
  const health = await trends(store, "28", { wanted: (m) => ["sleep", "resting_heart_rate"].includes(watchKey(m)!) });
  const { minor, quiet } = discretion(person, today);
  const allowed = <T extends { key: WatchKey | null }>(found: T[]) => (quiet ? found.filter((x) => !OF_THE_BODY.includes(x.key)) : found);
  const shown = !quiet && age !== null;
  const body = shown ? await bodyOf(store, person, age, measures) : null;
  const all = await goals(store);
  const aim = (key: WatchKey) => {
    const goal = all.find((g) => g.key === key && g.per === null);
    return goal && round((goal.value + (goal.max ?? goal.value)) / 2);
  };
  const [weight, fat] = [aim("weight"), aim("body_fat")];
  const weighed = measures.has("weight") && (await currentValue(store, measures.get("weight")!, null)) !== null;
  const documents = await store.documents({ activeOnly: true });
  const latest = (kind: string) => documents.filter((d) => d.kind.toLowerCase() === kind).at(-1) ?? null;
  return {
    person: { born, sex, height, shape, body: person.body },
    age, minor,
    missing: [...(born ? [] : ["born" as const]), ...(sex ? [] : ["sex" as const]), ...(height ? [] : ["height" as const]), ...(weighed ? [] : ["weight" as const])],
    body,
    // Losing weight without a word on fat means losing fat.
    body_goal: body && (weight !== undefined || fat !== undefined)
      ? { weight: weight ?? body.weight, fat: fat ?? round(Math.min(60, Math.max(3, 100 - (body.weight * (100 - body.fat)) / weight!))) }
      : null,
    rank: shown ? await rankOf(store, sex, age, body, measures, health) : null,
    goals: allowed(all),
    assessment: latest("assessment"),
  };
}
