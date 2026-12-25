import type { WatchKey } from "../../languages/index.ts";
import type { MeasureRow } from "../data/model.ts";
import { type Store, BELIEVED, COUNTS } from "../data/store.ts";
import { watchKey } from "../data/vocabulary.ts";
import { addDays, diffDays } from "../time.ts";
import { type Step, known } from "../training/cards.ts";
import { FIGURES, ends, optionsOf } from "../training/names.ts";
import { DAILY_LIFE, restingEnergy } from "./norms.ts";
import { ageOn, discretion } from "./profile.ts";
import { currentValue, named, stats } from "./stats.ts";

const WEEKS = 4;
const tens = (v: number) => Math.round(v / 10) * 10;
const round = (v: number) => Math.round(v * 2) / 2;
const listed = (sets: Map<string, number>) => [...sets].sort((a, b) => b[1] - a[1]).map(([muscle, n]) => `${muscle} ${round(n)}`).join(", ");

/** What they burn in a day, as a place to start from: it follows their weight and their sessions. */
async function energy(store: Store, measures: MeasureRow[]): Promise<string | null> {
  const [person, today] = [await store.person(), await store.today()];
  const { born, sex, height } = person;
  const of = (key: WatchKey) => measures.find((m) => watchKey(m) === key);
  const [scale, sport] = [of("weight"), of("activity_energy")];
  const weight = scale?.unit === "kg" ? await currentValue(store, scale, null) : null;
  if (!born || !sex || !height || weight === null || discretion(person, today).quiet) return null;
  const rest = restingEnergy(weight, height, ageOn(born, today), sex);
  const days = Object.entries(DAILY_LIFE).map(([life, [low, high]]) => `${tens(rest * low)} to ${tens(rest * high)} ${life}`);
  const burned = sport && (await stats(store, { ...named(sport), agg: "sum", from: addDays(today, 1 - 7 * WEEKS) })).value;
  return `Energy a day, in kcal, a place to start from and never a quota: about ${tens(rest)} at rest, so without sport ${days.join(", ")}. ${burned ? `The sport noted over ${WEEKS} weeks adds at most ${tens(burned / (7 * WEEKS))} a day on average.` : "Sport comes on top, and no figure says how much."} Their average weight over 3 to 4 weeks has the last word.`;
}

/** What `knowledge/` compares with the person's figures, worked out here so that the coach never counts. */
export async function signals(store: Store): Promise<string[]> {
  const today = await store.today();
  const measures = await store.measures();
  const found: string[] = [];

  const muscles = new Map(measures.filter((m) => m.subject !== null && watchKey(m) === FIGURES.muscle.key).map((m) => [m.id, m.subject!]));
  if (muscles.size) {
    const rows = await store.db.all<{ measure_id: number; day: string; total: number; guessed: boolean }>(
      `SELECT v.measure_id, min(e.day) AS day, sum(v.value) AS total, bool_or(coalesce(v.guessed, false)) AS guessed FROM measure_value v JOIN entry e ON e.id = v.entry_id
       WHERE e.person_id = ? AND ${COUNTS} AND ${BELIEVED} AND e.day > ? AND v.measure_id IN (${[...muscles].map(() => "?").join(", ")}) GROUP BY v.measure_id`,
      store.personId, addDays(today, -7 * WEEKS), ...muscles.keys(),
    );
    if (rows.length) {
      const first = rows.map((r) => r.day).sort()[0]!;
      const weeks = Math.min(WEEKS, Math.max(1, Math.ceil((diffDays(first, today) + 1) / 7)));
      found.push(`Sets done per muscle and week, over ${weeks} week${weeks > 1 ? "s" : ""}, ${rows.some((r) => r.guessed) ? "partly from the watch" : "from what they told"}, only in the sessions whose exercises were noted, so too low when some were not: ${listed(new Map(rows.map((r) => [muscles.get(r.measure_id)!, Number(r.total) / weeks])))}.`);
    }
  }

  const sessions = await store.agreedSessions();
  const step = sessions.some((s) => s.exercises?.length) ? await known(store) : null;
  const planned = new Map<string, number>();
  const ready = new Map<string, Step>();
  const above = new Map<string, Step>();
  let unknown = 0;
  for (const s of sessions.filter((x) => !x.optional))
    for (const e of step ? (s.exercises ?? []) : []) {
      const options = optionsOf(e).map(step!);
      const share = (e.pick ?? 1) / options.length;
      for (const o of options) {
        if (o.sets === undefined || o.unit === "km" || o.unit === "min") continue;
        const [low, high] = ends(o.sets);
        const sets = ((low + high) / 2) * share * (s.times ?? Math.max(1, s.days?.length ?? 1));
        if (!o.muscles.length) unknown += sets;
        // The first muscle takes the whole set, those that help take half.
        o.muscles.forEach((m, i) => planned.set(m, (planned.get(m) ?? 0) + (i ? sets / 2 : sets)));
        const { last, load, reps } = o;
        if (last && !last.guessed && last.load && load !== undefined && last.load > ends(load)[1]) above.set(o.name, o);
        else if (last && !last.guessed && last.load && last.reps && load !== undefined && reps !== undefined && last.load >= ends(load)[0] && last.reps >= ends(reps)[1] && (last.sets ?? low) >= low) ready.set(o.name, o);
      }
    }
  if (planned.size) found.push(`Sets the program gives per muscle and week: ${listed(planned)}${unknown ? `; ${round(unknown)} of exercises whose muscle is unknown` : ""}. Helping muscles count for half.`);
  if (above.size) found.push(`Lifted more than the program says, so suggest to update it: ${[...above.values()].map((o) => `${o.name} (${o.last!.load} kg on ${o.last!.day}, ${ends(o.load!).filter((x, i, all) => all.indexOf(x) === i).join(" to ")} in the program)`).join(", ")}.`);
  if (ready.size) found.push(`At the top of their repetitions last time, so ready for the smallest step up: ${[...ready.values()].map((o) => `${o.name} (${o.last!.reps} at ${o.last!.load} kg on ${o.last!.day})`).join(", ")}.`);

  const distances = measures.filter((m) => watchKey(m) === "distance").map((m) => m.id);
  if (distances.length) {
    const rows = await store.db.all<{ type: string; day: string; value: number; unit: string }>(
      `SELECT DISTINCT ON (e.type) e.type, e.day, v.value, m.unit FROM measure_value v JOIN entry e ON e.id = v.entry_id JOIN measure m ON m.id = v.measure_id
       WHERE e.person_id = ? AND ${COUNTS} AND e.day > ? AND v.measure_id IN (${distances.map(() => "?").join(", ")}) ORDER BY e.type, v.value DESC`,
      store.personId, addDays(today, -30), ...distances,
    );
    if (rows.length) found.push(`Longest in the last 30 days: ${rows.map((r) => `${r.type} ${round(r.value * 5) / 5} ${r.unit} (${r.day})`).join(", ")}.`);
  }
  const burned = await energy(store, measures);
  if (burned) found.push(burned);
  return found;
}
