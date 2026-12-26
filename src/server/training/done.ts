import type { Carded } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { isMeal, normal } from "../data/vocabulary.ts";
import { addDays } from "../time.ts";
import { type Week, type WeekItem, week } from "./session.ts";

/** `activity`: something they did, rather than something they said, ate or weighed. */
export type Noted = Carded & { activity: boolean };
const EFFORT = ["min", "h", "km", "m"];

/** What was noted that week, up to today. */
export async function noted(store: Store, { today, from, items }: Week): Promise<Noted[]> {
  const sunday = addDays(from, 6);
  if (from > today) return [];
  const kinds = new Set([...(await store.activityTypes()).map((x) => x.type), ...(await store.agreedSessions()).map((x) => x.type ?? ""), ...items.filter((x) => !x.note).map((x) => x.type)].map(normal));
  const did = (e: Carded) => !isMeal(e) && (e.planned_id !== null || e.auto === "waiting" || e.auto === "activity" || kinds.has(normal(e.type)) || e.measures.some((m) => EFFORT.includes(m.unit) || m.group !== null));
  return (await store.withCards(await store.entries(from, sunday < today ? sunday : today))).map((e) => ({ ...e, activity: did(e) }));
}

/** `card`: the figures of what was done. */
export type Lived = WeekItem & { card?: Carded["card"] };

/** The week as it goes, with what was done that nobody had planned. */
export async function lived(store: Store, from?: string): Promise<Omit<Week, "items"> & { items: Lived[] }> {
  const found = await week(store, from);
  const entries = await noted(store, found);
  const planned = new Set(found.items.flatMap((x) => (x.id === null ? [] : [x.id])));
  const beside = entries.filter((e) => e.activity && !planned.has(e.planned_id ?? 0)).map((e): Lived => ({
    id: null, entry_id: e.id, title: e.name, type: e.type, start: e.day, end: e.day, told_on: e.day, time: e.time, state: "confirmed", silence: "done", card: e.card,
    content: "", exercises: [], aim: null, duration: null, why: "", adapted: false, measures: [], choices: [], chosen: null, instead_of: null, number: null, agreed: null, usual: null, note: false,
  }));
  return { ...found, items: [...found.items.map((x) => ({ ...x, card: entries.find((e) => e.id === x.entry_id)?.card ?? [] })), ...beside] };
}
