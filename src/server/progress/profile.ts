import type { WatchKey } from "../../languages/index.ts";
import type { Doc, MeasureRow, Person, Target } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { ALL_DAY, watchKey } from "../data/vocabulary.ts";
import { addDays, bucketStart } from "../time.ts";
import {
  ANKLES_ENOUGH, HEALTHY_WAIST, LEAN_INDEX, type LiftPart, REACH_ENOUGH, SAID_IN, STAMINA_BEST, type Standing, anklesStanding, chairStanding, fatFromBmi, fatFromTape, fatStanding, gripStanding, healthyFat, heartStanding, jumpStanding, leanStanding, longJumpStanding, reachStanding, sprintStanding, staminaStanding,
  strengthStanding, vo2Standing, waistStanding,
} from "./norms.ts";
import { GIRTHS, type GirthKey, type Tape, tapeOf } from "./girths.ts";
import { type Effort, staminaOf } from "./stamina.ts";
import { LOOKS_BACK, currentValue, named, stats } from "./stats.ts";
import { strengthOf } from "./strength.ts";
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
  girths: Partial<Record<GirthKey, number>>;
  /** What else a scale says: guesses of its own, only worth their trend. */
  scale: { key: WatchKey; value: number; unit: string }[];
}
/** What the body can do and is today. Habits lead there, and have their place elsewhere. */
export type AxisKey = "endurance" | "strength" | "power" | "mobility" | "body";
export type PartKey = "oxygen" | "stamina" | "heart" | LiftPart | "grip" | "jump" | "long_jump" | "sprint" | "chair" | "toes" | "back" | "ankles" | "hips" | "wrists" | "lean" | "fat" | "waist";
/** One thing measured, against the people it can be compared with. */
export interface Part {
  key: PartKey;
  score: number;
  /** How much it counts in its axis. Nothing when no norm is sound enough: only the figure is shown. */
  weight: number;
  /** Out of 100 people of the same sex, and of the same age where it matters, how many they are ahead of. */
  ahead: number;
  value: number;
  unit: string;
  rough: boolean;
  /** Efforts nobody said were given in full: the true figure is likely higher. */
  ask: Pick<Effort, "entry" | "title" | "day" | "km" | "minutes">[];
  /** A step within reach, and the points it adds to the whole. Null when there is nothing healthy to push. */
  step: { value: number; points: number } | null;
}
/** A quality of the body: the weighted mean of what is known of it. */
export interface Axis {
  key: AxisKey;
  score: number;
  parts: Part[];
  unknown: PartKey[];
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
  /** The points each rank starts at. */
  ladder: number[];
  unknown: Pick<Axis, "key" | "unknown">[];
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
  /** Null for someone too young, or who does not want to see their body. */
  tape: Tape | null;
  goals: Goal[];
  assessment: Doc | null;
}

/** From how many points, and with how many axes known: the top asks for proof. */
const LADDER: { from: number; axes: number }[] = [[0, 2], [15, 2], [25, 2], [37, 2], [49, 3], [62, 3], [75, 4], [90, 4]].map(([from, axes]) => ({ from: from!, axes: axes! }));
const TIERS = 3;
/** What each quality is made of, and how much each part counts. */
const AXES: Record<AxisKey, Partial<Record<PartKey, number>>> = {
  endurance: { oxygen: 3, stamina: 2, heart: 1 },
  strength: { push: 2, pull: 2, legs: 2, grip: 1 },
  power: { jump: 2, long_jump: 2, sprint: 2, chair: 1 },
  mobility: { toes: 2, back: 2, ankles: 2, hips: 0, wrists: 0 },
  body: { lean: 2, fat: 2, waist: 1 },
};
/** What weighs less only refines: alone, it does not speak for the whole. */
const SPEAKS = 2;
/** How many points of an axis make a step: a season of work, not a dream. */
const STEP = 10;
/** Below this, a rank would say more about what is missing than about the person. */
const FEWEST_AXES = 2;
/** A great strength never hides what is left behind: the mean of the weakest axes makes half of the score. */
const WEAKEST = 2;
export const HEALTH: (WatchKey | null)[] = ["weight", "body_fat", "muscle_mass", "body_water", "bone_mass", "visceral_fat", ...GIRTHS, "vo2_max", "resting_heart_rate", "hrv", "sleep", "sleep_score", "body_battery", "stress", "steps", "pushes", "energy"];

/** What says something of the body itself: never shown to a minor, or to someone who turned it off. */
export const OF_THE_BODY: (WatchKey | null)[] = ["weight", "body_fat", "muscle_mass", "body_water", "bone_mass", "visceral_fat", ...GIRTHS];

/** What a scale works out from a small current, besides the share of fat. */
const SCALE: WatchKey[] = ["muscle_mass", "body_water", "bone_mass", "visceral_fat"];
/** In points of body fat: no way of guessing it at home does better. */
const MARGIN = 5;

const round = (n: number) => Math.round(n * 10) / 10;
const hundredth = (n: number) => Math.round(n * 100) / 100;

export function ageOn(born: string, today: string): number {
  return Number(today.slice(0, 4)) - Number(born.slice(0, 4)) - (today.slice(5) < born.slice(5) ? 1 : 0);
}

async function goals(store: Store, wanted: (target: Target) => boolean = () => true): Promise<Goal[]> {
  const found: Goal[] = [];
  const today = await store.today();
  const targets = (await store.targets()).filter(wanted);
  await store.gather(targets.map((x) => x.measure.id), addDays(today, -LOOKS_BACK));
  for (const { measure: m, value, max, per, by, start_value: start } of targets) {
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
  const girths: Body["girths"] = {};
  for (const key of GIRTHS) {
    const value = measures.get(key)?.unit === "cm" ? await now(key) : undefined;
    if (value !== undefined) girths[key] = value;
  }
  const tape = fatFromTape(girths, height, sex);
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
    lean_index: round(bmi * (1 - kept / 100)), lean_median: LEAN_INDEX[sex], girths, scale,
  };
}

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

const axisScore = (parts: Pick<Part, "score" | "weight">[]) => parts.reduce((sum, x) => sum + x.score * x.weight, 0) / parts.reduce((sum, x) => sum + x.weight, 0);

async function rankOf(store: Store, { sex, height }: Person, age: number, body: Body | null, measures: Map<WatchKey, MeasureRow>, health: Trend[]): Promise<Rank | null> {
  if (!sex) return null;
  const found = new Map<PartKey, Omit<Part, "weight" | "step"> & { step: { value: number; score: number } | null }>();
  /** `by` is the size and the way of a move, `limit` where it stops being wise. */
  const add = (key: PartKey, value: number, unit: string, stand: (x: number) => Standing, { by, limit, rough = false, ask = [] }: { by: number; limit: number; rough?: boolean; ask?: Part["ask"] }) => {
    const { score: now, ahead } = stand(value);
    const score = (x: number) => stand(x).score;
    let to = Math.ceil(value / by) * by;
    const wanted = Math.min(score(limit), now + STEP);
    const left = () => (by > 0 ? to < limit : to > limit);
    while (left() && score(to) < wanted) to += by;
    to = by > 0 ? Math.min(to, limit) : Math.max(to, limit);
    found.set(key, { key, score: now, ahead, value: hundredth(value), unit, rough, ask, step: score(to) > now ? { value: hundredth(to), score: score(to) } : null });
  };
  const latest = async (key: WatchKey) => {
    const m = measures.get(key);
    return m ? await currentValue(store, m, null) : null;
  };
  const oxygen = await latest("vo2_max");
  if (oxygen) add("oxygen", oxygen, measures.get("vo2_max")!.unit, (x) => vo2Standing(x, age, sex), { by: 0.5, limit: 80 });
  const stamina = await staminaOf(store);
  if (stamina) {
    const ask = stamina.efforts.filter((x) => x.full === null).map(({ entry, title, day, km, minutes }) => ({ entry, title, day, km: hundredth(km), minutes }));
    add("stamina", round(stamina.share), "%", staminaStanding, { by: 0.5, limit: STAMINA_BEST, rough: true, ask });
  }
  const heart = health.find((h) => h.key === "resting_heart_rate" && h.agg === "mean" && h.days >= 7 && !h.unreliable);
  if (heart) add("heart", heart.value!, heart.unit, (x) => heartStanding(x, sex), { by: -1, limit: Math.min(heart.value!, 50) });
  if (body) for (const [part, ratio] of await strengthOf(store, body.weight, sex)) {
    const kilos = body.weight * SAID_IN[part][sex];
    add(part, Math.round(ratio * kilos), "kg", (x) => strengthStanding(x / kilos, age, sex), { by: 2.5, limit: Infinity, rough: true });
  }
  const grip = await latest("grip");
  if (grip) add("grip", grip, "kg", (x) => gripStanding(x, age, sex), { by: 1, limit: Infinity });
  const jump = await latest("jump");
  if (jump) add("jump", jump, "cm", (x) => jumpStanding(x, age, sex), { by: 1, limit: Infinity });
  const long = await latest("long_jump");
  if (long) add("long_jump", long, "cm", (x) => longJumpStanding(x, age, sex), { by: 5, limit: Infinity });
  const sprint = await latest("sprint");
  if (sprint) add("sprint", sprint, "s", (x) => sprintStanding(x, age, sex), { by: -0.1, limit: 0, rough: true });
  const chair = await latest("chair_rises");
  if (chair && height) add("chair", chair, "s", (x) => chairStanding(x, height, age, sex), { by: -0.1, limit: Math.min(chair, 4) });
  const ankles = await latest("ankle_reach");
  if (ankles !== null) add("ankles", ankles, "cm", (x) => anklesStanding(x, age, sex), { by: 0.5, limit: Math.max(ankles, ANKLES_ENOUGH) });
  for (const [key, measure, unit] of [["hips", "hip_opening", "cm"], ["wrists", "wrist_bend", "°"]] as const) {
    const value = await latest(measure);
    if (value !== null) found.set(key, { key, score: 0, ahead: 0, value: hundredth(value), unit, rough: false, ask: [], step: null });
  }
  const waist = body && height && (await latest("waist"));
  if (waist) {
    const share = (100 * waist) / height;
    add("waist", round(share), "%", (x) => waistStanding(x, age, sex), { by: -0.5, limit: Math.min(share, HEALTHY_WAIST) });
  }
  for (const part of ["toes", "back"] as const) {
    const reach = await latest(`${part}_reach`);
    if (reach !== null) add(part, reach, "cm", (x) => reachStanding(part, x, age, sex), { by: 1, limit: Math.max(reach, REACH_ENOUGH[part]) });
  }
  // Inside what is healthy, the page never asks for less fat.
  if (body) {
    const [low, high] = body.healthy;
    const limit = body.fat > high ? high : Math.max(low, body.fat);
    add("fat", body.fat, "%", (x) => fatStanding(x, age, sex), { by: body.fat > high ? -0.5 : 0.5, limit, rough: body.from !== "measured" });
  }
  // From the weight alone, muscle and fat are the same guess twice.
  if (body && body.from !== "formula") add("lean", body.lean_index, "kg/m²", (x) => leanStanding(x, sex), { by: 0.1, limit: Math.max(body.lean_index, LEAN_INDEX[sex] * 1.3), rough: body.from !== "measured" });

  const all = (Object.keys(AXES) as AxisKey[]).map((key) => {
    const made = Object.entries(AXES[key]) as [PartKey, number][];
    return { key, parts: made.flatMap(([part, weight]) => (found.has(part) ? [{ ...found.get(part)!, weight }] : [])), unknown: made.flatMap(([part]) => (found.has(part) ? [] : [part])) };
  });
  const known = all.filter((a) => a.parts.some((x) => x.weight >= SPEAKS));
  if (known.length < FEWEST_AXES) return null;
  const scores = known.map((a) => axisScore(a.parts));
  const score = total(scores);
  /** The points of the whole, once one part has moved. */
  const gain = (axis: number, part: number, to: number) => round(total(scores.with(axis, axisScore(known[axis]!.parts.with(part, { ...known[axis]!.parts[part]!, score: to })))) - score);
  return {
    ...placeOf(score, known.length), score: Math.floor(score), ladder: LADDER.map((x) => x.from),
    axes: known.map((a, i) => ({
      key: a.key, score: Math.round(scores[i]!), unknown: a.unknown,
      parts: a.parts.map((x, j) => ({ ...x, score: Math.round(x.score), step: x.step && { value: x.step.value, points: gain(i, j, x.step.score) } })),
    })),
    unknown: all.filter((a) => !known.includes(a)).map(({ key, unknown }) => ({ key, unknown })),
  };
}

/** A growing body has other norms, and is nobody's business to grade. Anyone else may turn it off. */
export function discretion({ born, body }: Pick<Person, "born" | "body">, today: string): { minor: boolean; quiet: boolean } {
  const minor = born !== null && ageOn(born, today) < 18;
  return { minor, quiet: minor || !body };
}

/** Where the person wants to go: in words, and as figures. A rhythm to keep is only a means. */
export async function goalsOf(store: Store): Promise<{ aim: Doc | null; goals: Goal[] }> {
  const { quiet } = discretion(await store.person(), await store.today());
  const aim = (await store.documents({ activeOnly: true })).filter((d) => d.kind.toLowerCase() === "goal").at(-1) ?? null;
  return { aim, goals: (await goals(store, (x) => x.per === null)).filter((g) => !quiet || !OF_THE_BODY.includes(g.key)) };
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
  await store.gather([...measures].filter(([key, m]) => m.daily !== "sum" && (key === "resting_heart_rate" || !ALL_DAY.includes(key))).map(([, m]) => m.id), addDays(today, -LOOKS_BACK));
  const health = await trends(store, "28", { wanted: (m) => watchKey(m) === "resting_heart_rate" });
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
    rank: shown ? await rankOf(store, person, age, body, measures, health) : null,
    tape: quiet ? null : await tapeOf(store, measures),
    goals: allowed(all),
    assessment: latest("assessment"),
  };
}
