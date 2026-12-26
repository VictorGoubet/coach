import { inOrder } from "../data/db.ts";
import type { Carded, Planned } from "../data/model.ts";
import type { ViewSpec } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { addDays, weekStart } from "../time.ts";

/** More of them say little more, and take the room of the day. */
const CALENDAR_WEEKS = 4;

export type ResolvedView =
  | { type: "calendar"; title: string; from: string; to: string; planned: Planned[]; /** The days with an activity, planned or not. */ active: string[] }
  | { type: "list"; title: string; items: string[]; entries: Carded[] }
  | { type: "text"; title: string; body: string };

export type ShownView = { id: number } & ResolvedView;

async function resolve(store: Store, spec: ViewSpec): Promise<ResolvedView> {
  const today = await store.today();
  const { title } = spec;
  switch (spec.type) {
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

/** What the coach chose to show on Today. */
export const views = async (store: Store): Promise<ShownView[]> => inOrder(await store.views(), async (v) => ({ id: v.id, ...(await resolve(store, v.spec)) }));
