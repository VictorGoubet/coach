import { start } from "../coach/start.ts";
import type { Carded, LifeEvent, Meeting, Morning, Planned } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { morningOf } from "../memory/morning.ts";
import { type SourceStatus, sourceStatus } from "../sources/index.ts";
import { addDays, weekStart } from "../time.ts";
import { dayOf } from "../training/days.ts";
import { type Day, calendar, noted } from "../training/done.ts";
import { week } from "../training/session.ts";

export interface PageData {
  /** Nobody has talked to the coach yet. */
  fresh: boolean;
  /** How far the first meeting went, while it is not over. */
  meeting: Meeting | null;
  today: string;
  week: { day: string; planned: Planned[]; entries: Carded[] }[];
  this_week: Planned[];
  calendar: Day[];
  /** What the coach decided for today, once it did. */
  morning: Morning | null;
  /** Those of the week. */
  events: LifeEvent[];
  /** Something was done today already. */
  active_today: boolean;
  sources: SourceStatus[];
  last_backup: string | null;
}

/** Meals have their own screen. */
export async function page(store: Store): Promise<PageData> {
  const today = await store.today();
  const monday = weekStart(today);
  const now = await week(store);
  const done = await noted(store, now);
  const { fresh, meeting } = await start(store);
  return {
    fresh,
    meeting,
    today,
    // The strip shows dated items; those left open within the week are listed apart.
    week: Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((day) => ({
      day,
      planned: now.items.filter((x) => dayOf(x, today) === day).toSorted((a, b) => (a.time ?? "").localeCompare(b.time ?? "")),
      entries: done.filter((e) => e.day <= day && (e.end_day ?? e.day) >= day).toReversed(),
    })),
    // Optional and free within the week, it is not for today unless somebody said so.
    this_week: now.items.filter((x) => x.start !== x.end && !(x.laid && x.optional)),
    calendar: await calendar(store),
    morning: await morningOf(store),
    events: (await store.events()).filter((e) => (e.end ?? "9999") >= monday && e.start <= addDays(monday, 6)),
    active_today: (await store.activeDays(today, today)).length > 0,
    sources: await sourceStatus(store.db),
    last_backup: await store.lastBackup(),
  };
}
