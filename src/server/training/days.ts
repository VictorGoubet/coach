import { addDays, dayNumber, weekStart } from "../time.ts";
import type { PlannedState } from "../data/model.ts";
import type { WeekItem } from "./session.ts";

type Placed = Pick<WeekItem, "start" | "end"> & { agreed?: WeekItem["agreed"] };

/** The days of a week it can take place: its own, those the program leaves to choose from, or all those it covers. */
export function possibleDays(x: Placed, monday = weekStart(x.start)): string[] {
  const covered = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((day) => day >= x.start && day <= x.end);
  const among = [...(x.agreed?.days ?? []), ...(x.agreed?.or_days ?? [])];
  return covered.length === 7 && among.length ? covered.filter((day) => among.includes(dayNumber(day))) : covered;
}
export const lastDay = (x: Placed): string => (x.end > addDays(weekStart(x.start), 6) ? x.end : possibleDays(x).at(-1)!);

/** Optional, its day is over and nobody said a word: it was not done. */
export const stateOf = (x: Placed & Pick<WeekItem, "silence" | "state">, today: string): WeekItem["state"] =>
  x.silence === "optional" && (x.state === "planned" || x.state === "unknown") && lastDay(x) < today ? "not_done" : x.state;

/** Done, not done or still to do. The rest was taken out of the plan: the page never shows it. */
export const takesPlace = ({ state }: { state: PlannedState }) => state !== "cancelled" && state !== "paused";
