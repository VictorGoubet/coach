import type { AgreedSession, Planned } from "../../server/data/model.ts";
import { addDays } from "../../server/time.ts";
import { capital, weekday } from "./client.ts";
import { t } from "./language.ts";

/** Any Monday, to name the days of a week without a date. */
const MONDAY = "2024-01-01";
export const dayAt = (n: number) => addDays(MONDAY, n - 1);

/** The usual days, then the words that days do not say. */
export function daysOf({ when, days = [], or_days: others = [] }: Pick<AgreedSession, "when" | "days" | "or_days">): string {
  const names = days.concat(others).map((d) => weekday(dayAt(d)));
  const named = days.length === 7 ? t.program.every_day : names.join(others.length ? t.program.or : ", ");
  return [capital(named), when].filter(Boolean).join(" · ");
}

/** One page for one moment, to follow or told. */
export const linkTo = ({ id }: { id: number }) => `#moment-${id}`;

/** Something to do, and not only to think of. */
export const isSession = ({ kind }: Pick<Planned, "kind">) => kind === "activity";

/** Told, or assumed from silence. */
export const isDone = ({ state }: Pick<Planned, "state">) => state === "done" || state === "assumed";
