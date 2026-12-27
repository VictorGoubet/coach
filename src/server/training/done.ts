import type { Carded, Planned, State } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { addDays, weekStart } from "../time.ts";
import { dayOf, stateOf, takesPlace } from "./days.ts";
import { type Week, week } from "./session.ts";

/** What was noted that week, up to today. */
export async function noted(store: Store, { today, from }: Pick<Week, "today" | "from">): Promise<Carded[]> {
  const sunday = addDays(from, 6);
  return from > today ? [] : store.withCards(await store.entries(from, sunday < today ? sunday : today));
}

export interface Day {
  day: string;
  sessions: { id: number; title: string; state: State }[];
}

/** What a look at the last weeks covers, this one included. */
const WEEKS = 4;

/** Every session of the last weeks on its day, planned or not. */
export async function calendar(store: Store): Promise<Day[]> {
  const today = await store.today();
  const from = addDays(weekStart(today), 7 * (1 - WEEKS));
  const days = Array.from({ length: 7 * WEEKS }, (_, i) => addDays(from, i));
  const planned = (await store.planned(from, days.at(-1)!)).filter((p) => p.kind === "activity" && takesPlace(p));
  const known = new Set(planned.map((p) => p.id));
  const beside = (await store.entries(from, today)).filter((e) => e.kind === "activity" && !known.has(e.id));
  return days.map((day) => ({
    day,
    sessions: [
      ...planned.filter((p) => dayOf(p, today) === day).map((p) => ({ id: p.id, title: p.title, state: stateOf(p, today) })),
      ...beside.filter((e) => e.day <= day && (e.end_day ?? e.day) >= day).map((e) => ({ id: e.id, title: e.title, state: "done" as const })),
    ],
  }));
}

/** `card`: the figures of what was done. */
export type Lived = Planned & { card: Carded["card"] };

/** The sessions of the week as it goes, with those done that nobody had planned. */
export async function lived(store: Store, from?: string): Promise<Omit<Week, "items"> & { items: Lived[] }> {
  const found = await week(store, from);
  const entries = await noted(store, found);
  const planned = new Set(found.items.map((x) => x.id));
  const beside = entries.filter((e) => e.kind === "activity" && !planned.has(e.id)).map((e): Lived => ({
    id: e.id, title: e.title, type: e.type, kind: e.kind, start: e.day, end: e.day, time: e.time, state: "done", told: true, done_on: e.day, card: e.card,
    optional: false, laid: false, agreed: null, content: "", exercises: [], aim: null, duration: null, why: "", adapted: false, measures: [], choices: [], chosen: null,
  }));
  return { ...found, items: [...found.items.filter((x) => x.kind === "activity").map((x) => ({ ...x, card: entries.find((e) => e.id === x.id)?.card ?? [] })), ...beside] };
}
