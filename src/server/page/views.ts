import type { Carded, Planned } from "../data/model.ts";
import { UserError, type ViewSpec } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { type StatsResult, stats } from "../progress/stats.ts";
import { PERIODS, stepsOf } from "../progress/trends.ts";
import { addDays, bucketStart, weekStart } from "../time.ts";

/** More of them say little more, and take the room of the day. */
const CALENDAR_WEEKS = 4;

export type ResolvedView =
  | { type: "line" | "bars"; title: string; by: "day" | "week" | "month"; /** Not the step its title may name. */ regrouped: boolean; stats: StatsResult }
  | { type: "number"; title: string; days: number; stats: StatsResult; previous: number | null }
  | { type: "calendar"; title: string; from: string; to: string; planned: Planned[]; /** The days with an activity, planned or not. */ active: string[] }
  | { type: "list"; title: string; items: string[]; entries: Carded[] }
  | { type: "text"; title: string; body: string }
  | { type: "error"; title: string; message: string };

export type ShownView = { id: number } & ResolvedView;

/** `period` is the one the person picked. Without it, the one the coach chose. */
async function resolve(store: Store, spec: ViewSpec, period?: number): Promise<ResolvedView> {
  const today = await store.today();
  const { title } = spec;
  switch (spec.type) {
    case "line":
    case "bars": {
      const { type, name, subject, agg } = spec;
      const steps = period === undefined ? [spec.by] : stepsOf(period);
      const by = steps.includes(spec.by) ? spec.by : spec.by === "month" ? steps.at(-1)! : steps[0]!;
      const first = addDays(today, 1 - (period ?? spec.days));
      // Whole weeks and months only: a cut first bucket would look like a drop.
      const from = bucketStart(first, by);
      return { type, title, by, regrouped: by !== spec.by, stats: await stats(store, { name, subject, agg, by, from }) };
    }
    case "number": {
      const { name, subject, agg } = spec;
      const days = period ?? spec.days;
      const from = addDays(today, 1 - days);
      const before = await stats(store, { name, subject, agg, from: addDays(from, -days), to: addDays(from, -1) });
      return { type: "number", title, days, stats: await stats(store, { name, subject, agg, from }), previous: days === PERIODS.at(-1) ? null : before.value };
    }
    case "calendar": {
      const to = addDays(weekStart(today), 6);
      const from = addDays(to, 1 - 7 * Math.min(spec.weeks, CALENDAR_WEEKS));
      return { type: "calendar", title, from, to, planned: await store.planned(from, to), active: await store.activeDays(from, today) };
    }
    case "list":
      return {
        type: "list",
        title,
        items: spec.items ?? [],
        entries: spec.entry_type ? await store.withCards(await store.entries("0000-01-01", today, spec.entry_type, spec.limit ?? 10)) : [],
      };
    case "text":
      return { type: "text", title, body: spec.body };
  }
}

/** What the coach chose to show: figures in Stats, the rest in Today. */
export async function views(store: Store, figures: boolean, period?: number): Promise<ShownView[]> {
  const found: ShownView[] = [];
  for (const v of await store.views()) {
    if (["line", "bars", "number"].includes(v.spec.type) !== figures) continue;
    try {
      found.push({ id: v.id, ...(await resolve(store, v.spec, period)) });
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
