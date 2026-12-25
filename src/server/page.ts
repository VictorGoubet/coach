import { UserError, type ViewSpec } from "./schemas.ts";
import { type WeekItem, week } from "./session.ts";
import { type SourceStatus, sourceStatus } from "./sources/index.ts";
import { start } from "./start.ts";
import { type StatsResult, stats } from "./stats.ts";
import { addDays, weekStart } from "./time.ts";
import type { Carded, Entry, LifeEvent, Planned } from "./model.ts";
import type { Store } from "./store.ts";

export type ResolvedView =
  | { type: "line" | "bars"; title: string; by: "day" | "week" | "month"; stats: StatsResult }
  | { type: "number"; title: string; days: number; stats: StatsResult; previous: number | null }
  | { type: "calendar"; title: string; from: string; to: string; planned: Planned[]; /** The days with an activity, planned or not. */ active: string[] }
  | { type: "list"; title: string; items: string[]; entries: Entry[] }
  | { type: "text"; title: string; body: string }
  | { type: "error"; title: string; message: string };

export type ShownView = { id: number } & ResolvedView;

export interface PageData {
  /** Nobody has talked to the coach yet. */
  fresh: boolean;
  name: string;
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

async function resolve(store: Store, spec: ViewSpec): Promise<ResolvedView> {
  const today = await store.today();
  const { title } = spec;
  switch (spec.type) {
    case "line":
    case "bars": {
      const { type, by, name, subject, agg } = spec;
      const first = addDays(today, 1 - spec.days);
      // Whole weeks and months only: a cut first bucket would look like a drop.
      const from = by === "week" ? weekStart(first) : by === "month" ? `${first.slice(0, 7)}-01` : first;
      return { type, title, by, stats: await stats(store, { name, subject, agg, by, from }) };
    }
    case "number": {
      const { name, subject, agg, days } = spec;
      const from = addDays(today, 1 - days);
      const before = await stats(store, { name, subject, agg, from: addDays(from, -days), to: addDays(from, -1) });
      return { type: "number", title, days, stats: await stats(store, { name, subject, agg, from }), previous: before.value };
    }
    case "calendar": {
      const to = addDays(weekStart(today), 6);
      const from = addDays(to, 1 - 7 * spec.weeks);
      return { type: "calendar", title, from, to, planned: await store.planned(from, to), active: await store.activeDays(from, today) };
    }
    case "list":
      return {
        type: "list",
        title,
        items: spec.items ?? [],
        entries: spec.entry_type ? await store.entries("0000-01-01", today, spec.entry_type, spec.limit ?? 10) : [],
      };
    case "text":
      return { type: "text", title, body: spec.body };
  }
}

/** What the coach chose to show: figures in Stats, the rest in Today. */
export async function views(store: Store, figures: boolean): Promise<ShownView[]> {
  const found: ShownView[] = [];
  for (const v of await store.views()) {
    if (["line", "bars", "number"].includes(v.spec.type) !== figures) continue;
    try {
      found.push({ id: v.id, ...(await resolve(store, v.spec)) });
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      found.push({ id: v.id, type: "error", title: v.spec.title, message: error.message });
    }
  }
  return found;
}

/** Those of figures with nothing to draw, so that the coach changes or removes them. */
export async function emptyViews(store: Store): Promise<{ view: number; title: string }[]> {
  return (await views(store, true)).filter((v) => v.type === "error" || ("stats" in v && v.stats.value === null && v.stats.buckets.every((b) => b.value === null))).map(({ id, title }) => ({ view: id, title }));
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
  const backup = await store.db.get<{ at: string | null }>("SELECT max(at) AS at FROM backup_run");
  const done = await store.withCards(await store.entries(monday, today));
  return {
    fresh: (await start(store)).fresh,
    name: (await store.person()).name,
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
    last_backup: backup?.at ?? null,
  };
}
