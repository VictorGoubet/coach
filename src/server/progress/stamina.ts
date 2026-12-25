import type { MeasureRow } from "../data/model.ts";
import { COUNTS, type Store } from "../data/store.ts";
import { watchKey } from "../data/vocabulary.ts";
import { STAMINA_BEST } from "./norms.ts";
import { addDays, diffDays } from "../time.ts";

const DAYS = 365;
/** In minutes: below, speed says more of the engine than of what lasts. */
const [SHORT, LONG] = [6, 45];
/** Two efforts too close in distance say nothing of what fades. */
const APART = 1.8;

interface Effort {
  type: string;
  day: string;
  km: number;
  minutes: number;
}

/**
 * How much speed is lost each time an effort lasts longer, from two of them given in full.
 * Speed falls with the logarithm of time past six minutes: Emig and Peltonen, 2020.
 */
function fading(short: Effort, long: Effort): number {
  const faster = short.km / short.minutes / (long.km / long.minutes);
  const [from, to] = [Math.log(short.minutes / SHORT), Math.log(long.minutes / SHORT)];
  return (faster - 1) / (faster * to - from);
}
/** The share of the speed of one hour that is left over two, in percent. */
const kept = (loss: number) => (100 * (1 - loss * Math.log(120 / SHORT))) / (1 - loss * Math.log(60 / SHORT));

/** What is left of their speed when it lasts, from their latest long effort in full and the nearest shorter one of the same activity. */
export async function staminaOf(store: Store, measures: MeasureRow[]): Promise<number | null> {
  const ids = (key: string) => measures.filter((m) => watchKey(m) === key).map((m) => m.id);
  const [full, distance, duration] = [ids("all_out"), ids("distance"), ids("duration")];
  if (!full.length || !distance.length || !duration.length) return null;
  const marks = (of: number[]) => of.map(() => "?").join(", ");
  const efforts = await store.db.all<Effort>(
    `SELECT e.type, e.day, max(d.value) AS km, max(t.value) AS minutes FROM entry e
     JOIN measure_value f ON f.entry_id = e.id AND f.measure_id IN (${marks(full)}) AND f.value > 0
     JOIN measure_value d ON d.entry_id = e.id AND d.measure_id IN (${marks(distance)}) AND d.value > 0
     JOIN measure_value t ON t.entry_id = e.id AND t.measure_id IN (${marks(duration)})
     WHERE e.person_id = ? AND ${COUNTS} AND e.day >= ? GROUP BY e.id, e.type, e.day HAVING max(t.value) >= ? ORDER BY e.day DESC, e.id DESC`,
    ...full, ...distance, ...duration, store.personId, addDays(await store.today(), -DAYS), SHORT,
  );
  for (const long of efforts) {
    if (long.minutes < LONG) continue;
    const apart = (x: Effort) => Math.abs(diffDays(x.day, long.day));
    const shares = efforts.filter((x) => x.type === long.type && long.km >= x.km * APART && x.minutes < long.minutes).sort((a, b) => apart(a) - apart(b)).map((x) => kept(fading(x, long)));
    // Better than the best means that the shorter one was not given in full.
    const share = shares.find((x) => x > 0 && x <= STAMINA_BEST);
    if (share) return share;
  }
  return null;
}
