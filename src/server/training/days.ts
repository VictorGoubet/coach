import { addDays, weekStart } from "../time.ts";
import type { WeekItem } from "./session.ts";

/** The last day it could take place, when the program leaves a choice of days. */
export const lastDay = (x: Pick<WeekItem, "start" | "end"> & { agreed?: WeekItem["agreed"] }): string => {
  const days = [...(x.agreed?.days ?? []), ...(x.agreed?.or_days ?? [])];
  const last = days.length && x.start !== x.end ? addDays(weekStart(x.start), Math.max(...days) - 1) : x.end;
  return last < x.end ? last : x.end;
};
/** Optional, its day is over and nobody said a word: it was not done. */
export const stateOf = (x: WeekItem, today: string): WeekItem["state"] =>
  x.silence === "optional" && (x.state === "planned" || x.state === "unknown") && lastDay(x) < today ? "not_done" : x.state;
