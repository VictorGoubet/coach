import { start } from "../coach/start.ts";
import type { Carded, LifeEvent } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { type SourceStatus, sourceStatus } from "../sources/index.ts";
import { addDays, weekStart } from "../time.ts";
import { type WeekItem, week } from "../training/session.ts";
import { type ShownView, views } from "./views.ts";

export interface PageData {
  /** Nobody has talked to the coach yet. */
  fresh: boolean;
  today: string;
  /** `moved` holds what the program has that day, and that takes another one this week. */
  week: { day: string; planned: WeekItem[]; moved: WeekItem[]; entries: Carded[] }[];
  this_week: WeekItem[];
  /** Those of the week, then what comes. */
  events: LifeEvent[];
  /** Something was done today already. */
  active_today: boolean;
  planned_tomorrow: WeekItem[];
  sources: SourceStatus[];
  /** The ones without figures: those are in Stats. */
  views: ShownView[];
  last_backup: string | null;
}

export async function page(store: Store): Promise<PageData> {
  const today = await store.today();
  const monday = weekStart(today);
  const tomorrow = addDays(today, 1);
  const { items } = await week(store);
  const next = tomorrow > addDays(monday, 6) ? (await week(store, tomorrow)).items : items;
  const meals = (await store.planned(monday, addDays(monday, 7))).filter((p) => p.silence === "unknown" && p.state !== "cancelled").map((p): WeekItem => ({ ...p, number: null, agreed: null, usual: null }));
  // Nobody knows what became of a past day of the program that nothing was said of.
  const known = [...items, ...meals].filter((x) => x.id !== null || x.state !== "unknown");
  const done = await store.withCards(await store.entries(monday, today));
  return {
    fresh: (await start(store)).fresh,
    today,
    // The strip shows dated items; those left open within the week are listed apart.
    week: Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((day) => ({
      day,
      planned: known.filter((x) => x.start === day && x.end === day).toSorted((a, b) => (a.time ?? "").localeCompare(b.time ?? "")),
      moved: items.filter((x) => x.usual === day && x.state !== "cancelled"),
      entries: done.filter((e) => e.day <= day && (e.end_day ?? e.day) >= day).toReversed(),
    })),
    this_week: known.filter((x) => x.start !== x.end && (x.id !== null || x.silence !== "optional")),
    events: (await store.events()).filter((e) => (e.end ?? "9999") >= monday && e.start <= addDays(today, 21)),
    active_today: (await store.activeDays(today, today)).length > 0,
    planned_tomorrow: [...next, ...meals].filter((x) => x.start === tomorrow && x.end === tomorrow && x.state !== "cancelled"),
    sources: await sourceStatus(store.db),
    views: await views(store, false),
    last_backup: await store.lastBackup(),
  };
}
