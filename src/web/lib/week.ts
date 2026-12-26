import { addDays } from "../../server/time.ts";
import type { Program } from "../../server/training/program.ts";
import type { WeekItem } from "../../server/training/session.ts";
import { capital, weekday } from "./client.ts";
import { t } from "./language.ts";

/** Any Monday, to name the days of a week without a date. */
const MONDAY = "2024-01-01";
export const dayAt = (n: number) => addDays(MONDAY, n - 1);

/** The usual days, then the words that days do not say. */
export function daysOf({ when, days = [], or_days: others = [] }: Pick<NonNullable<Program["sessions"]>[number], "when" | "days" | "or_days">): string {
  const names = days.concat(others).map((d) => weekday(dayAt(d)));
  const named = days.length === 7 ? t.program.every_day : names.join(others.length ? t.program.or : ", ");
  return [capital(named), when].filter(Boolean).join(" · ");
}

/** One page for one session: what was told of it, once it was. */
export const linkTo = (x: WeekItem) => (x.entry_id !== null ? `#entry-${x.entry_id}` : x.id === null ? `#session-${x.number}@${x.start}` : `#planned-${x.id}`);

/** Told, or supposed from silence. */
export const isDone = ({ state }: Pick<WeekItem, "state">) => state === "confirmed" || state === "supposed";
/** It does not take place. */
export const isOff = ({ state }: Pick<WeekItem, "state">) => state === "cancelled" || state === "paused";

/** What makes it differ from the program, in a few words. */
export const change = (x: WeekItem): string | false =>
  isOff(x) ? capital(t.states[x.state]) : x.instead_of ? t.week.replaces(x.instead_of) : x.usual ? t.week.instead(weekday(x.usual)) : x.adapted && x.state === "planned" && t.week.adapted;
