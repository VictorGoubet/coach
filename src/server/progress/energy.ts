import type { WatchKey } from "../../languages/index.ts";
import type { MeasureRow } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { factor, watchKey } from "../data/vocabulary.ts";
import { addDays } from "../time.ts";
import { DAILY_LIFE, restingEnergy } from "./norms.ts";
import { ageOn, discretion } from "./profile.ts";
import { currentValue, figure } from "./stats.ts";

const WEEKS = 4;
const tens = (n: number) => Math.round(n / 10) * 10;

export interface Energy {
  rest: number;
  /** A whole day without sport, from the lowest to the highest. */
  days: Record<keyof typeof DAILY_LIFE, [number, number]>;
  /** What the sport noted lately adds to an average day, at most. */
  sport: number | null;
}

/** What they burn in a day, in kcal, as a place to start from: it follows their weight and their sessions. */
export async function energyOf(store: Store, measures: MeasureRow[]): Promise<Energy | null> {
  const [person, today] = [await store.person(), await store.today()];
  const { born, sex, height } = person;
  const of = (key: WatchKey) => measures.find((m) => watchKey(m) === key);
  const [scale, sport] = [of("weight"), of("activity_energy")];
  const times = scale ? factor(scale.unit, "kg") : null;
  const weight = scale && times !== null ? await currentValue(store, scale, null) : null;
  if (!born || !sex || !height || weight === null || discretion(person, today).quiet) return null;
  const rest = restingEnergy(weight * times!, height, ageOn(born, today), sex);
  const day = ([low, high]: readonly [number, number]): [number, number] => [tens(rest * low), tens(rest * high)];
  const burned = sport && (await figure(store, sport, { agg: "sum", from: addDays(today, 1 - 7 * WEEKS) })).value;
  return { rest: tens(rest), days: { seated: day(DAILY_LIFE.seated), standing: day(DAILY_LIFE.standing) }, sport: burned ? tens(burned / (7 * WEEKS)) : null };
}

export interface Burned {
  low: number;
  high: number;
}

/** What each day burned: as the watch says once the day is over, otherwise a quiet to an active day, and the sport of that day on top. */
export async function burnedBy(store: Store, measures: MeasureRow[], from: string, to: string): Promise<Map<string, Burned>> {
  const { quiet } = discretion(await store.person(), to);
  if (quiet) return new Map();
  const daily = async (key: WatchKey) => {
    const measure = measures.find((m) => watchKey(m) === key && m.unit === "kcal");
    return new Map(measure ? (await figure(store, measure, { agg: "sum", by: "day", from, to })).buckets.map((b) => [b.start, b.value ?? 0]) : []);
  };
  const [energy, seen, sport] = [await energyOf(store, measures), await daily("energy"), await daily("activity_energy")];
  const found = new Map<string, Burned>();
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const whole = seen.get(day);
    // Less than at rest: the watch was not worn.
    if (whole && day < to && whole > (energy?.rest ?? 0)) found.set(day, { low: whole, high: whole });
    else if (energy) found.set(day, { low: energy.days.seated[0] + (sport.get(day) ?? 0), high: energy.days.standing[1] + (sport.get(day) ?? 0) });
  }
  return found;
}

export const describeEnergy = ({ rest, days: { seated, standing }, sport }: Energy) =>
  `Energy a day, in kcal, a place to start from and never a quota: about ${rest} at rest, so without sport ${seated.join(" to ")} mostly seated, ${standing.join(" to ")} mostly on their feet. ${sport ? `The sport noted over ${WEEKS} weeks adds at most ${sport} a day on average.` : "Sport comes on top, and no figure says how much."} Their average weight over 3 to 4 weeks has the last word.`;
