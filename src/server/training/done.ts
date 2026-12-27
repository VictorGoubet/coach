import type { Carded, Planned } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { addDays } from "../time.ts";
import { type Week, week } from "./session.ts";

/** What was noted that week, up to today. */
export async function noted(store: Store, { today, from }: Pick<Week, "today" | "from">): Promise<Carded[]> {
  const sunday = addDays(from, 6);
  return from > today ? [] : store.withCards(await store.entries(from, sunday < today ? sunday : today));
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
