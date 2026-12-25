import type { WatchKey } from "../../languages/index.ts";
import type { Doc, MeasureRow, Person, Target } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { watchKey } from "../data/vocabulary.ts";
import { addDays, bucketStart, weekStart } from "../time.ts";
import { LEAN_INDEX, type Standing, activityStanding, fatFromBmi, fatFromTape, fatStanding, healthyFat, heartStanding, leanStanding, regularityScore, sleepScore, vo2Standing } from "./norms.ts";
import { currentValue, named, stats } from "./stats.ts";
import { type Trend, trends } from "./trends.ts";

export interface Body {
  weight: number;
  fat: number;
  low: number;
  high: number;
  /** What the share of fat rests on, from the surest to the roughest. */
  from: "measured" | "tape" | "coach" | "formula";
  healthy: [number, number];
  /** Everything but fat, over height squared, next to the median of the same sex. */
  lean_index: number;
  lean_median: number;
  /** With a tape, in centimetres. */
  waist: number | null;
  /** What else a scale says: guesses of its own, only worth their trend. */
  scale: { key: WatchKey; value: number; unit: string }[];
}
export type AxisKey = "endurance" | "activity" | "regularity" | "composition" | "muscle" | "sleep" | "heart";
export interface Axis {
  key: AxisKey;
  score: number;
  /** Out of 100 people of the same sex, and of the same age where it matters, how many they are ahead of. Null when nobody counted. */
  ahead: number | null;
  value: number;
  unit: string;
  rough: boolean;
  /** A step within reach, and the points it adds to the whole. Null when there is nothing healthy to push. */
  step: { value: number; points: number } | null;
}
/** A place in `ladder`, from 0, and one of its three tiers, from 0. */
export interface Place {
  grade: number;
  tier: number;
}
export interface Rank extends Place {
  score: number;
  /** The next tier and the points left before it, null at the very top. */
  next: (Place & { missing: number }) | null;
  /** How many more axes must be known before the next tier, whatever the points. */
  unproven: number;
  ladder: { from: number; axes: number }[];
  unknown: AxisKey[];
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

/** From how many points, and with how many axes known: the top asks for proof. */
const LADDER: Rank["ladder"] = [[0, 3], [15, 3], [25, 3], [37, 3], [49, 4], [62, 5], [75, 6], [90, 7]].map(([from, axes]) => ({ from: from!, axes: axes! }));
const TIERS = 3;
const AXES: AxisKey[] = ["endurance", "activity", "regularity", "composition", "muscle", "sleep", "heart"];
/** How many points of an axis make a step: a season of work, not a dream. */
const STEP = 10;
/** Regularity looks back over a year. */
const WEEKS = 52;
/** Below this, a rank would say more about what is missing than about the person. */
const FEWEST_AXES = 3;
/** A great strength never hides what is left behind: the mean of the weakest axes makes half of the score. */
const WEAKEST = 3;
export const HEALTH: (WatchKey | null)[] = ["weight", "body_fat", "muscle_mass", "body_water", "bone_mass", "visceral_fat", "waist", "vo2_max", "resting_heart_rate", "hrv", "sleep", "sleep_score", "body_battery", "stress", "steps", "pushes", "energy"];

/** What says something of the body itself: never shown to a minor, or to someone who turned it off. */
export const OF_THE_BODY: (WatchKey | null)[] = ["weight", "body_fat", "muscle_mass", "body_water", "bone_mass", "visceral_fat", "waist", "neck", "hips"];

/** What a scale works out from a small current, besides the share of fat. */
const SCALE: WatchKey[] = ["muscle_mass", "body_water", "bone_mass", "visceral_fat"];
/** In points of body fat: no way of guessing it at home does better. */
const MARGIN = 5;

const round = (n: number) => Math.round(n * 10) / 10;

export function ageOn(born: string, today: string): number {
  return Number(today.slice(0, 4)) - Number(born.slice(0, 4)) - (today.slice(5) < born.slice(5) ? 1 : 0);
}

async function goals(store: Store): Promise<Goal[]> {
  const found: Goal[] = [];
  const today = await store.today();
  for (const { measure: m, value, max, per, by, start_value: start } of await store.targets()) {
    const now = await currentValue(store, m, per);
    const since = bucketStart(today, per ?? "day");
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
  const [fat, from] = row
    ? [row.value, row.estimated ? "coach" as const : "measured" as const]
    : tape !== null ? [tape, "tape" as const] : [fatFromBmi(bmi, age, sex), "formula" as const];
  const scale: Body["scale"] = [];
  for (const key of SCALE) {
    const value = await now(key);
    if (value !== undefined) scale.push({ key, value: round(value), unit: measures.get(key)!.unit });
  }
  const kept = Math.min(60, Math.max(3, fat));
  return {
    weight, fat: round(kept), low: round(row?.low ?? Math.max(3, kept - MARGIN)), high: round(row?.high ?? kept + MARGIN), from, healthy: healthyFat(age, sex),
    lean_index: round(bmi * (1 - kept / 100)), lean_median: LEAN_INDEX[sex], waist: waist ?? null, scale,
  };
}

const uncounted = (score: (x: number) => number) => (x: number): Standing => ({ ahead: null, score: score(x) });
const mean = (values: number[]) => values.reduce((a, x) => a + x, 0) / values.length;
const total = (scores: number[]) => (mean(scores) + mean(scores.toSorted((a, b) => a - b).slice(0, WEAKEST))) / 2;
const floorOf = ({ grade, tier }: Place) => {
  const { from } = LADDER[grade]!;
  return from + (((LADDER[grade + 1]?.from ?? 100) - from) * tier) / TIERS;
};

function placeOf(score: number, known: number): Pick<Rank, "grade" | "tier" | "next" | "unproven"> {
  const grade = LADDER.findLastIndex((x) => score >= x.from && known >= x.axes);
  let tier = TIERS - 1;
  while (tier > 0 && score < floorOf({ grade, tier })) tier--;
  const next = tier < TIERS - 1 ? { grade, tier: tier + 1 } : grade < LADDER.length - 1 ? { grade: grade + 1, tier: 0 } : null;
  return { grade, tier, next: next && { ...next, missing: Math.max(0, Math.ceil(floorOf(next) - score)) }, unproven: next ? Math.max(0, LADDER[next.grade]!.axes - known) : 0 };
}

async function rankOf(store: Store, sex: Person["sex"], age: number, body: Body | null, measures: Map<WatchKey, MeasureRow>, health: Trend[]): Promise<Rank | null> {
  const today = await store.today();
  const axes: Axis[] = [];
  const steps = new Map<AxisKey, { value: number; raise: number }>();
  /** `by` is the size and the way of a move, `limit` where it stops being wise. */
  const add = (key: AxisKey, value: number, unit: string, stand: (x: number) => Standing, { by, limit, rough = false }: { by: number; limit: number; rough?: boolean }) => {
    const { score: now, ahead } = stand(value);
    const score = (x: number) => stand(x).score;
    let to = Math.ceil(value / by) * by;
    const wanted = Math.min(score(limit), now + STEP);
    const left = () => (by > 0 ? to < limit : to > limit);
    while (left() && score(to) < wanted) to += by;
    to = by > 0 ? Math.min(to, limit) : Math.max(to, limit);
    if (score(to) > now) steps.set(key, { value: round(to), raise: score(to) - now });
    axes.push({ key, score: Math.round(now), ahead, value: round(value), unit, rough, step: null });
  };
  const vo2 = measures.get("vo2_max");
  const oxygen = vo2 && (await currentValue(store, vo2, null));
  if (sex && oxygen) add("endurance", oxygen, vo2!.unit, (x) => vo2Standing(x, age, sex), { by: 0.5, limit: 80 });
  const duration = measures.get("duration");
  const minutes = duration?.unit === "min" ? await currentValue(store, duration, "week") : null;
  if (minutes !== null) add("activity", minutes, "min", activityStanding, { by: 15, limit: Math.max(minutes, 450) });
  const first = addDays(weekStart(today), -7 * WEEKS);
  const days = await store.activeDays(first, addDays(weekStart(today), -1));
  if (days.length) {
    const full = [...Map.groupBy(days, weekStart).values()].filter((d) => d.length >= 2).length;
    add("regularity", full, `/${WEEKS}`, uncounted(regularityScore), { by: 1, limit: WEEKS });
  }
  // Inside what is healthy, the page never asks for less fat.
  if (body && sex) {
    const [low, high] = body.healthy;
    const limit = body.fat > high ? high : Math.max(low, body.fat);
    add("composition", body.fat, "%", (x) => fatStanding(x, age, sex), { by: body.fat > high ? -0.5 : 0.5, limit, rough: body.from !== "measured" });
  }
  // From the weight alone, muscle and fat are the same guess twice.
  if (body && sex && body.from !== "formula") add("muscle", body.lean_index, "kg/m²", (x) => leanStanding(x, sex), { by: 0.1, limit: Math.max(body.lean_index, LEAN_INDEX[sex] * 1.3), rough: body.from !== "measured" });
  const recent = (key: WatchKey, least: number) => health.find((h) => h.key === key && h.agg === "mean" && h.days >= least && !h.unreliable);
  const sleep = recent("sleep", 7);
  if (sleep?.unit === "h") add("sleep", sleep.value!, "h", uncounted(sleepScore), sleep.value! > 9 ? { by: -0.25, limit: 9 } : { by: 0.25, limit: Math.max(sleep.value!, 8) });
  const heart = recent("resting_heart_rate", 7);
  if (heart && sex) add("heart", heart.value!, heart.unit, (x) => heartStanding(x, sex), { by: -1, limit: Math.min(heart.value!, 50) });
  if (axes.length < FEWEST_AXES) return null;
  const scores = axes.map((a) => a.score);
  const score = total(scores);
  axes.forEach((a, i) => {
    const step = steps.get(a.key);
    if (step) a.step = { value: step.value, points: round(total(scores.with(i, a.score + step.raise)) - score) };
  });
  return {
    ...placeOf(score, axes.length), score: Math.floor(score), axes, ladder: LADDER,
    unknown: AXES.filter((key) => !axes.some((a) => a.key === key)),
  };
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
