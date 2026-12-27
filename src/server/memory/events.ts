import type { Planned, PlannedState } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { addDays, weekStart } from "../time.ts";

/** How far to look when nobody knows when it ends. */
const OPEN_DAYS = 9;

/** The sessions of this week and the next an event falls on, so that the coach settles them at once. Without a known end, or when it only changed, only the next ones. */
export async function sessionsDuring(store: Store, ids: number[], from: string | null): Promise<{ moment: number; title: string; start: string; end: string; state: PlannedState }[]> {
  const found = new Map<number, Planned>();
  const today = await store.today();
  const horizon = addDays(weekStart(today), 13);
  for (const e of (await store.events()).filter((x) => ids.includes(x.id) && x.effect !== "none")) {
    const open = e.end ?? addDays(e.start > today ? e.start : today, OPEN_DAYS);
    const to = open < horizon ? open : horizon;
    for (const p of await store.planned(e.start, to)) if (p.silence !== "unknown" && p.state !== "cancelled" && p.state !== "confirmed" && (from === null || p.end >= from)) found.set(p.id, p);
  }
  return [...found.values()].slice(0, 30).map(({ id, title, start, end, state }) => ({ moment: id, title, start, end, state }));
}
