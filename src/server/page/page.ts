import { start } from "../coach/start.ts";
import type { Carded, LifeEvent, Meeting, Morning } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { isMeal, normal } from "../data/vocabulary.ts";
import { morningOf } from "../memory/morning.ts";
import { type SourceStatus, sourceStatus } from "../sources/index.ts";
import { addDays, weekStart } from "../time.ts";
import { type WeekItem, week } from "../training/session.ts";
import { type ShownView, views } from "./views.ts";

/** `activity`: something they did, rather than something they said, ate or weighed. */
export type Noted = Carded & { activity: boolean };
const EFFORT = ["min", "h", "km", "m"];

export interface PageData {
  /** Nobody has talked to the coach yet. */
  fresh: boolean;
  /** How far the first meeting went, while it is not over. */
  meeting: Meeting | null;
  today: string;
  /** `moved` holds what the program has that day, and that takes another one this week. */
  week: { day: string; planned: WeekItem[]; moved: WeekItem[]; entries: Noted[] }[];
  this_week: WeekItem[];
  /** What the coach decided for today, once it did. */
  morning: Morning | null;
  /** Those of the week, then what comes. */
  events: LifeEvent[];
  /** Something was done today already. */
  active_today: boolean;
  sources: SourceStatus[];
  /** The ones without figures: those are in Stats. */
  views: ShownView[];
  last_backup: string | null;
}

/** Meals have their own screen. */
export async function page(store: Store): Promise<PageData> {
  const today = await store.today();
  const monday = weekStart(today);
  const { items } = await week(store);
  // Nobody knows what became of a past day of the program that nothing was said of.
  const known = items.filter((x) => x.id !== null || x.state !== "unknown");
  const kinds = new Set([...(await store.activityTypes()).map((x) => x.type), ...((await store.agreedSessions()) ?? []).map((x) => x.type ?? ""), ...items.filter((x) => !x.note).map((x) => x.type)].map(normal));
  const did = (e: Carded) => !isMeal(e) && (e.planned_id !== null || e.auto === "waiting" || e.auto === "activity" || kinds.has(normal(e.type)) || e.measures.some((m) => EFFORT.includes(m.unit) || m.group !== null));
  const done = (await store.withCards(await store.entries(monday, today))).map((e) => ({ ...e, activity: did(e) }));
  const { fresh, meeting } = await start(store);
  return {
    fresh,
    meeting,
    today,
    // The strip shows dated items; those left open within the week are listed apart.
    week: Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((day) => ({
      day,
      planned: known.filter((x) => x.start === day && x.end === day).toSorted((a, b) => (a.time ?? "").localeCompare(b.time ?? "")),
      moved: items.filter((x) => x.usual === day && x.state !== "cancelled"),
      entries: done.filter((e) => e.day <= day && (e.end_day ?? e.day) >= day).toReversed(),
    })),
    this_week: known.filter((x) => x.start !== x.end && (x.id !== null || x.silence !== "optional")),
    morning: await morningOf(store),
    events: (await store.events()).filter((e) => (e.end ?? "9999") >= monday && e.start <= addDays(today, 21)),
    active_today: (await store.activeDays(today, today)).length > 0,
    sources: await sourceStatus(store.db),
    views: await views(store, false),
    last_backup: await store.lastBackup(),
  };
}
