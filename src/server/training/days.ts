import type { Planned, State } from "../data/model.ts";
import { addDays, dayNumber, weekStart } from "../time.ts";

type Placed = Pick<Planned, "start" | "end" | "agreed">;

/** The days of a week it can take place: its own, those the program leaves to choose from, or all those it covers. */
export function possibleDays(x: Placed, monday = weekStart(x.start)): string[] {
  const covered = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((day) => day >= x.start && day <= x.end);
  const among = [...(x.agreed?.days ?? []), ...(x.agreed?.or_days ?? [])];
  return covered.length === 7 && among.length ? covered.filter((day) => among.includes(dayNumber(day))) : covered;
}
export const lastDay = (x: Placed): string => (x.end > addDays(weekStart(x.start), 6) ? x.end : possibleDays(x).at(-1)!);

/** The day it shows on: the one it was done, the only one it can take, or its last once they are over. Null while it is still free. */
export const dayOf = (x: Placed & Pick<Planned, "done_on">, today: string): string | null =>
  x.done_on ?? (x.start === x.end || x.end < today ? x.end : null);

/** Optional, its day is over and nobody said a word: it was not done. */
export const stateOf = (x: Placed & Pick<Planned, "optional" | "state">, today: string): State =>
  x.optional && (x.state === "planned" || x.state === "unknown") && lastDay(x) < today ? "missed" : x.state;

/** Done, not done or still to do. The rest was taken out of the plan: the page never shows it. */
export const takesPlace = ({ state }: { state: State }) => state !== "cancelled" && state !== "paused";
