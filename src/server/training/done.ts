import type { Carded } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { addDays } from "../time.ts";
import { type Week, type WeekItem, week } from "./session.ts";

/** `activity`: something they did, rather than something they said, ate or weighed. */
export type Noted = Carded & { activity: boolean };

/** What was noted that week, up to today. */
export async function noted(store: Store, { today, from }: Pick<Week, "today" | "from">): Promise<Noted[]> {
  const sunday = addDays(from, 6);
  if (from > today) return [];
  const entries = await store.entries(from, sunday < today ? sunday : today);
  return (await store.withCards(entries)).map((e) => ({ ...e, activity: e.kind === "activity" }));
}

/** `card`: the figures of what was done. */
export type Lived = WeekItem & { card?: Carded["card"] };

/** The sessions of the week as it goes, with those done that nobody had planned. */
export async function lived(store: Store, from?: string): Promise<Omit<Week, "items"> & { items: Lived[] }> {
  const found = await week(store, from);
  const entries = await noted(store, found);
  const planned = new Set(found.items.flatMap((x) => (x.id === null ? [] : [x.id])));
  const beside = entries.filter((e) => e.activity && !planned.has(e.planned_id ?? 0)).map((e): Lived => ({
    id: null, entry_id: e.id, title: e.name, type: e.type, kind: e.kind, start: e.day, end: e.day, told_on: e.day, time: e.time, state: "confirmed", silence: "done", card: e.card,
    content: "", exercises: [], aim: null, duration: null, why: "", adapted: false, measures: [], choices: [], chosen: null, instead_of: null, number: null, agreed: null, usual: null, note: false,
  }));
  return { ...found, items: [...found.items.filter((x) => !x.note).map((x) => ({ ...x, card: entries.find((e) => e.id === x.entry_id)?.card ?? [] })), ...beside] };
}
