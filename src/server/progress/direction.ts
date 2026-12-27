import type { WatchKey } from "../../languages/index.ts";
import type { MeasureRow, Person, Planned, Target } from "../data/model.ts";
import { type Store, pausing } from "../data/store.ts";
import { label, normal, watchKey } from "../data/vocabulary.ts";
import { addDays, diffDays, longDay, weekStart } from "../time.ts";
import { known } from "../training/cards.ts";
import { takesPlace } from "../training/days.ts";
import { optionsOf } from "../training/names.ts";
import { OF_THE_BODY, discretion } from "./profile.ts";
import { LOOKS_BACK, currentValue, figure, lineThrough, startOf } from "./stats.ts";
import { MOST_REPS, oneRep } from "./strength.ts";

/** Whether the work was done, and whether it did anything: one does not go without the other. */
type Verdict =
  | "forward"
  /** They get closer, but not by the day they want. */
  | "slow"
  | "holding"
  /** The work is there and nothing moves: the plan is in question, not the person. */
  | "stalled"
  /** The work is there and nothing measured says what it gives. */
  | "unmeasured"
  | "unsure"
  | "little"
  | "away"
  | "paused";
export type Way = 1 | 0 | -1;
export interface Work {
  /** Next to what was planned, or to their own usual when too little was. */
  basis: "plan" | "usual";
  done: number;
  expected: number;
  /** How many of the done ones nobody confirmed. */
  assumed: number;
  /** Taken out of these weeks, and replaced by nothing. */
  dropped: number;
}
export type Result = { way: Way; guessed: boolean } & (
  | { kind: "measure"; key: WatchKey | null; name: string; subject: string | null; unit: string; from: number; to: number; goal: number | null; reached: boolean; /** To stay in, not to go past. */ range: boolean; /** The day they want it, and the one it comes at the speed of these weeks. */ by: string | null; arrives: string | null }
  | { kind: "strength"; up: string[]; flat: string[]; down: string[] }
);
export interface GoalResult {
  title: string;
  /** Null as long as nothing measured tells. */
  way: Way | null;
  results: Result[];
  /** What should tell, by name. Empty when nothing was linked to it. */
  followed: string[];
}
export interface Direction {
  /** For the first goal, or for all the targets while no goal was named. */
  verdict: Verdict;
  /** From -1, going back, to 1, going forward. Holding is the middle third. */
  position: number;
  work: Work | null;
  results: Result[];
  goals: GoalResult[];
  /** Measured, but tied to nothing they want: the verdict leaves them out. */
  beside: Result[];
  /** Only recognised by a watch and never confirmed: nothing is concluded from them. */
  unsure: string[];
}

const WORK_DAYS = 28;
const RESULT_DAYS = 56;
/** Under these, a share or a slope says nothing. */
const FEWEST_SESSIONS = 4;
const FEWEST_POINTS = 4;
const FEWEST_DAYS = 14;
/** About a third of the usual volume is enough to hold, see `strength#maintenance-dose`. */
const HOLDS = 1 / 3;
const BUILDS = 3 / 4;
const EDGE = 1 / 3;
/** What a scale says of fat moves this much without anything changing. */
const LEAST: Partial<Record<WatchKey, number>> = { body_fat: 1 };

/** Further than this, a speed says nothing of a day. */
const FARTHEST_DAYS = 730;
/** A straight line through a few figures is not precise to the week. */
const WEEKS_LATE = 2;

const round = (n: number) => Math.round(n * 10) / 10;

interface Point { day: string; value: number }

/** Where the line through the points starts and ends, when it moves more than they scatter around it. */
export function move(points: Point[], least = 0): { from: number; to: number; way: Way; per_day: number } | null {
  if (points.length < FEWEST_POINTS || diffDays(points[0]!.day, points.at(-1)!.day) < FEWEST_DAYS) return null;
  const xs = points.map((p) => diffDays(points[0]!.day, p.day));
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const { at } = lineThrough(xs, points.map((p) => p.value));
  const scatter = Math.sqrt(points.reduce((a, p, i) => a + (p.value - at(xs[i]!)) ** 2, 0) / (points.length - 2));
  const [from, to] = [at(0), at(xs.at(-1)!)];
  // What is said is what was measured, over a week when it is measured often.
  const around = (x: number) => round(mean(points.filter((_, i) => Math.abs(xs[i]! - x) < 7).map((p) => p.value)));
  const real = Math.abs(to - from) > Math.max(1.5 * scatter, Math.abs(at(mean(xs))) * 0.01, least);
  return { from: around(0), to: around(xs.at(-1)!), way: real ? (to > from ? 1 : -1) : 0, per_day: (to - from) / xs.at(-1)! };
}

async function pointsOf(store: Store, m: MeasureRow): Promise<{ points: Point[]; guessed: boolean }> {
  const found = await figure(store, m, { agg: "mean", by: "day", from: addDays(await store.today(), 1 - RESULT_DAYS), checked: true });
  return { points: found.buckets.flatMap((b) => (b.value === null ? [] : [{ day: b.start, value: b.value }])), guessed: found.estimated === true };
}

/** A rhythm to keep is work. What gets closer to a figure is a result. */
async function toward(store: Store, target: Target): Promise<Result | null> {
  const { measure: m, value, max, by } = target;
  const { points, guessed } = await pointsOf(store, m);
  const moved = move(points, LEAST[watchKey(m)!]);
  const now = await currentValue(store, m, null, { checked: true });
  if (now === null) return null;
  const start = await startOf(store, target);
  const [low, high] = [Math.min(value, max ?? value), Math.max(value, max ?? value)];
  const reached = max !== null ? now >= low && now <= high : start !== null && start !== value ? (value > start ? now >= value : now <= value) : Math.abs(now - value) <= Math.abs(value) * 0.01;
  if (!moved && !reached) return null;
  const wanted = now < low ? 1 : -1;
  const goal = now < low ? low : now > high ? high : value;
  const way = reached ? 1 : ((moved!.way * wanted) as Way) || 0;
  const days = !reached && way === 1 ? Math.ceil((goal - now) / moved!.per_day) : Infinity;
  return {
    kind: "measure", key: watchKey(m), name: m.name, subject: m.subject, unit: m.unit, guessed, reached, range: max !== null, goal, by, arrives: days <= FARTHEST_DAYS ? addDays(await store.today(), days) : null,
    from: moved?.from ?? round(now), to: moved?.to ?? round(now), way,
  };
}

/** What the loads and the repetitions say of a maximum, exercise by exercise, taken together. */
async function strength(store: Store): Promise<{ result: Result | null; unsure: string[] }> {
  const exercises = (await store.agreedSessions()).flatMap((s) => s.exercises ?? []).flatMap(optionsOf);
  const unsure: string[] = [];
  if (!exercises.length) return { result: null, unsure };
  const step = await known(store);
  const first = addDays(await store.today(), 1 - RESULT_DAYS);
  const ways = new Map<string, Way>();
  for (const e of exercises) {
    if (ways.has(e.name) || unsure.includes(e.name)) continue;
    const { loads, last } = step(e);
    if (last?.guessed) {
      if (loads.some((l) => l.day >= first)) unsure.push(e.name);
      continue;
    }
    const moved = move(loads.filter((l) => l.day >= first && (l.reps ?? 1) <= MOST_REPS).map((l) => ({ day: l.day, value: oneRep(l.load, l.reps) })));
    if (!moved) continue;
    ways.set(e.name, moved.way);
  }
  if (!ways.size) return { result: null, unsure };
  const of = (way: Way) => [...ways].filter(([, w]) => w === way).map(([name]) => name);
  const [up, flat, down] = [of(1), of(0), of(-1)];
  const share = (up.length - down.length) / ways.size;
  return { result: { kind: "strength", way: share >= EDGE ? 1 : share <= -EDGE ? -1 : 0, guessed: false, up, flat, down }, unsure };
}

/** Without a figure to reach, only the side counts. */
async function trend(store: Store, m: MeasureRow, better: "up" | "down"): Promise<Result | null> {
  const { points, guessed } = await pointsOf(store, m);
  const moved = move(points, LEAST[watchKey(m)!]);
  return moved && { kind: "measure", key: watchKey(m), name: m.name, subject: m.subject, unit: m.unit, guessed, goal: null, reached: false, range: false, by: null, arrives: null, from: moved.from, to: moved.to, way: (better === "up" ? moved.way : -moved.way || 0) as Way };
}

const meanWay = (results: Result[]) => results.reduce((sum, x) => sum + x.way, 0) / results.length;
const sideOf = (mean: number): Way => (mean > EDGE ? 1 : mean < -EDGE ? -1 : 0);

async function resultsOf(store: Store): Promise<Pick<Direction, "results" | "goals" | "beside" | "unsure"> & { strong: boolean }> {
  const person = await store.person();
  const { quiet } = discretion(person, await store.today());
  const measures = (await store.measures()).filter((m) => !(quiet && OF_THE_BODY.includes(watchKey(m))));
  const targets = (await store.targets()).filter((x) => x.per === null);
  const seen = new Set<string>();
  const vo2 = measures.find((m) => watchKey(m) === "vo2_max");
  await store.gather([...new Set([...person.goals.flatMap((g) => g.measures.map((x) => x.id)), ...targets.map((x) => x.measure.id), ...(vo2 ? [vo2.id] : [])])], addDays(await store.today(), -LOOKS_BACK));
  const resultOf = async (m: MeasureRow, better: Person["goals"][number]["measures"][number]["better"]) => {
    seen.add(m.id);
    const target = targets.find((x) => x.measure.id === m.id);
    return target ? toward(store, target) : better && trend(store, m, better);
  };
  const { result: loads, unsure } = await strength(store);
  const goals: GoalResult[] = [];
  let strong = false;
  for (const g of person.goals) {
    const linked = g.measures.flatMap((x) => { const m = measures.find((y) => y.id === x.id); return m ? [{ m, better: x.better }] : []; });
    if (g.measures.length && !linked.length && !g.strength) continue;
    if (!goals.length) strong = g.strength;
    const found: (Result | null)[] = [];
    for (const { m, better } of linked) found.push(await resultOf(m, better));
    if (g.strength) found.push(loads);
    const results = found.filter((x) => x !== null);
    goals.push({ title: g.title, way: results.length ? sideOf(meanWay(results)) : null, results, followed: [...linked.map(({ m }) => label(m)), ...(g.strength ? ["the loads of the program"] : [])] });
  }
  const left: (Result | null)[] = [];
  for (const { measure } of targets) if (!seen.has(measure.id) && measures.some((m) => m.id === measure.id)) left.push(await resultOf(measure, null));
  if (!person.goals.some((g) => g.strength)) left.push(loads);
  const others = left.filter((x) => x !== null);
  const beside = [vo2 && !seen.has(vo2.id) ? await trend(store, vo2, "up") : null].filter((x) => x !== null);
  return goals.length
    ? { results: goals[0]!.results, goals, beside: [...others, ...beside], unsure, strong }
    : { results: others, goals, beside, unsure, strong: true };
}

/** The sessions that left these weeks with nothing in their place: no other week, nothing else they did, and no pause in their life. */
async function droppedOf(store: Store, planned: Planned[], from: string, to: string): Promise<number> {
  const events = await store.events();
  const out = planned.filter((p) => p.state === "cancelled" && !pausing(events, p)).length;
  if (!out) return 0;
  const titleOf = (p: Planned) => normal(p.agreed?.title ?? p.title);
  const usual = new Map((await store.agreedSessions()).map((s) => [normal(s.title), s.times ?? Math.max(1, s.days?.length ?? 0)]));
  const weeks = Map.groupBy(planned.filter(takesPlace), (p) => `${weekStart(p.start)} ${titleOf(p)}`);
  const added = usual.size ? [...weeks.values()].reduce((n, items) => n + Math.max(0, items.length - (usual.get(titleOf(items[0]!)) ?? 0)), 0) : 0;
  const beside = (await store.unplanned(from)).filter((e) => e.day <= to).length;
  return Math.max(0, out - added - beside);
}

async function workOf(store: Store): Promise<Work | null> {
  const today = await store.today();
  const [from, to] = [addDays(today, -WORK_DAYS), addDays(today, -1)];
  const all = (await store.planned(from, to)).filter((p) => p.end <= to && p.kind !== "meal" && !p.optional);
  const [planned, dropped] = [all.filter(takesPlace), await droppedOf(store, all, from, to)];
  if (planned.length + dropped >= FEWEST_SESSIONS) {
    const assumed = planned.filter((p) => p.state === "assumed").length;
    return { basis: "plan", done: assumed + planned.filter((p) => p.state === "done").length, expected: planned.length, assumed, dropped };
  }
  const usual = Math.round((await store.activeDays(addDays(from, -3 * WORK_DAYS), addDays(from, -1))).length / 3);
  return usual >= FEWEST_SESSIONS ? { basis: "usual", done: (await store.activeDays(from, to)).length, expected: usual, assumed: 0, dropped: 0 } : null;
}

/** From -1 to 1, the middle third being what holds without building. What was taken out was not done either. */
function levelOf({ done, expected, dropped }: Work): number {
  const share = Math.min(1, done / (expected + dropped));
  if (share < HOLDS) return -1 + (share / HOLDS) * (1 - EDGE);
  if (share < BUILDS) return -EDGE + ((share - HOLDS) / (BUILDS - HOLDS)) * 2 * EDGE;
  return EDGE + ((share - BUILDS) / (1 - BUILDS)) * (1 - EDGE);
}

export function judge(work: Work | null, results: Result[]): { verdict: Verdict; position: number } | null {
  const w = work && levelOf(work);
  const r = results.length ? meanWay(results) : null;
  if (r === null) {
    if (w === null) return null;
    return w >= EDGE ? { verdict: "unmeasured", position: EDGE } : { verdict: w <= -EDGE ? "little" : "holding", position: w };
  }
  // Results come late: the lack of work says where they are going, while the work alone proves nothing.
  const weight = w === null ? 0 : w < 0 ? 0.5 : 0.25;
  const position = r * (1 - weight) + (w ?? 0) * weight;
  if (position > EDGE) return { verdict: "forward", position };
  if (position < -EDGE) return { verdict: w !== null && w <= -EDGE && r > -EDGE ? "little" : "away", position };
  return { verdict: w !== null && w >= EDGE ? "stalled" : "holding", position };
}

/** Is the person going where they want to go? Null as long as nothing allows an answer. */
export async function direction(store: Store): Promise<Direction | null> {
  const today = await store.today();
  const from = addDays(today, -WORK_DAYS);
  const work = await workOf(store);
  const { strong, ...told } = await resultsOf(store);
  const paused = (await store.events()).filter((e) => e.effect === "pause").flatMap((e) => {
    const [first, last] = [e.start > from ? e.start : from, e.end === null || e.end > today ? today : e.end];
    return first <= last ? Array.from({ length: diffDays(first, last) + 1 }, (_, i) => addDays(first, i)) : [];
  });
  if (new Set(paused).size * 2 >= WORK_DAYS) return { verdict: "paused", position: 0, work, ...told };
  const found = judge(work, told.results);
  if (strong && told.unsure.length && (!found || found.verdict === "unmeasured")) return { verdict: "unsure", position: 0, work, ...told };
  if (!found) return null;
  const slow = found.verdict === "forward" && told.results.some((r) => r.kind === "measure" && weeksLate(r) >= WEEKS_LATE);
  return { verdict: slow ? "slow" : found.verdict, position: Math.round((slow ? Math.min(found.position, EDGE) : found.position) * 100) / 100, work, ...told };
}

const WAYS: Record<Way, string> = { 1: "going the right way", 0: "not moving", [-1]: "going the wrong way" };
const TO_DO: Record<Verdict, string> = {
  forward: "Keep the plan. Say what works.",
  slow: "They get closer, but after the day they want. Say what works. Say this too, early and once, but in its own moment, never on top of a pain, a loss or a bad day: then do more, take longer, or aim for less (playbook section 11).",
  holding: "Enough to hold, not to build. Say so, and ask if that is what they want for now: if not, playbook section 11.",
  stalled: "The work is there, the results are not: go through playbook section 10 with them before asking for more.",
  unmeasured: "Nothing measured says if it works: agree on one figure tied to the goal (playbook section 10).",
  unsure: "Only what the watch guessed could say, and it is often wrong: conclude nothing, have the exercises confirmed.",
  little: "Too little work to get there. Say it, find what gets in the way, then settle it with them: do more, take longer, or aim for less (playbook section 11).",
  away: "Results move away from the goal: look for the cause with them (playbook section 10).",
  paused: "Most of the last weeks were a pause: judge nothing, prepare the return (playbook section 5).",
};

/** How many weeks after the day they want it, at this speed. */
function weeksLate({ way, reached, by, arrives }: Extract<Result, { kind: "measure" }>): number {
  if (reached || !by || way !== 1) return 0;
  return arrives ? Math.max(0, Math.ceil(diffDays(by, arrives) / 7)) : Infinity;
}

/** When it comes at this speed, next to when they want it. */
function speed(x: Extract<Result, { kind: "measure" }>): string {
  const { way, reached, goal, by, arrives } = x;
  if (reached || goal === null || (!by && !arrives)) return "";
  const late = weeksLate(x);
  const comes = arrives ? `at this speed around ${longDay(arrives)}${by ? `, ${late ? `${late} week${late > 1 ? "s" : ""} too late` : "in time"}` : ""}` : way === 1 ? "at this speed not within two years" : "at this speed never";
  return `; ${goal} wanted${by ? ` by ${longDay(by)}` : ""}, ${comes}`;
}

const inWords = (x: Result) =>
  x.kind === "strength"
    ? `strength ${WAYS[x.way]} (${[["up", x.up], ["same", x.flat], ["down", x.down]].filter(([, n]) => n!.length).map(([w, n]) => `${w}: ${(n as string[]).slice(0, 6).join(", ")}`).join("; ")})`
    : `${label(x)} ${x.reached ? (x.range ? "in the range they want to stay in" : "at the goal, so agree on what comes next") : WAYS[x.way]} (${x.reached ? "" : `${x.from} to `}${x.to} ${x.unit}`.trimEnd() + `${x.guessed ? ", partly estimated" : ""}${speed(x)})`;

/** The same thing in words, for the coach. */
export function describeDirection({ verdict, work, results, goals, beside, unsure }: Direction): string[] {
  const did = work && `Work over ${WORK_DAYS / 7} weeks: ${work.done} ${work.basis === "plan" ? `of ${work.expected} planned sessions` : `active days, usually ${work.expected}`}${work.assumed ? `, ${work.assumed} only assumed` : ""}.${work.dropped ? ` ${work.dropped} more ${work.dropped === 1 ? "was" : "were"} taken out and replaced by nothing: that makes ${work.done} of ${work.expected + work.dropped}.` : ""}`;
  const all = (found: Result[]) => found.map(inWords).join("; ");
  return [
    `${verdict.toUpperCase()}${goals[0] ? ` for their first goal, "${goals[0].title}"` : ""}. ${TO_DO[verdict]}`,
    ...(did ? [did] : []),
    ...goals.map((g, i) => `Goal ${i + 1}, "${g.title}": ${g.results.length ? `${all(g.results)}.` : g.followed.length ? `UNMEASURED so far: ${g.followed.join(", ")} must be noted ${FEWEST_POINTS} times over ${FEWEST_DAYS} days.` : "UNMEASURED, nothing is linked to it. Agree on a figure, then link it with `goals`."}`),
    ...(!goals.length && results.length ? [`Results over ${RESULT_DAYS / 7} weeks: ${all(results)}.`] : []),
    ...(beside.length ? [`Measured, but tied to no goal, so it says nothing of where they want to go: ${all(beside)}.`] : []),
    ...(unsure.length ? [`Not enough sure figures for ${unsure.slice(0, 6).join(", ")}: only the watch saw them, so they are left out. Say so, and have them confirmed.`] : []),
  ];
}
