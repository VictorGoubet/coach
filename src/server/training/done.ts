import type { Carded, Entry } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { isMeal, isNote, isRecalled, normal, ofTheTape, watchKey } from "../data/vocabulary.ts";
import { OF_THE_BODY } from "../progress/profile.ts";
import { addDays } from "../time.ts";
import { type Week, type WeekItem, week } from "./session.ts";

/** `activity`: something they did, rather than something they said, ate or weighed. */
export type Noted = Carded & { activity: boolean };
const EFFORT = ["min", "h", "km", "m"];

/** What was noted that week, up to today. */
export async function noted(store: Store, { today, from }: Pick<Week, "today" | "from">): Promise<Noted[]> {
  const sunday = addDays(from, 6);
  if (from > today) return [];
  const kinds = new Set([...(await store.activityTypes()).map((x) => x.type), ...(await store.agreedSessions()).map((x) => x.type ?? "")].map(normal));
  const body = new Set((await store.measures()).filter((m) => ofTheTape(m) || OF_THE_BODY.includes(watchKey(m))).map((m) => m.id));
  const entries = await store.entries(from, sunday < today ? sunday : today);
  const answered = new Map((await store.plannedById(entries.flatMap((e) => e.planned_id ?? []))).map((p) => [p.id, p]));
  const did = (e: Entry) => {
    if (e.auto === "waiting" || e.auto === "activity") return true;
    const planned = answered.get(e.planned_id ?? 0);
    if (isMeal(e) || isNote(e) || (planned && isNote(planned)) || (e.measures.length > 0 && e.measures.every((m) => body.has(m.measure_id)))) return false;
    return planned !== undefined || e.measures.some((m) => EFFORT.includes(m.unit)) || (!isRecalled(e) && (kinds.has(normal(e.type)) || e.measures.some((m) => m.group !== null)));
  };
  return (await store.withCards(entries)).map((e) => ({ ...e, activity: did(e) }));
}

/** `card`: the figures of what was done. */
export type Lived = WeekItem & { card?: Carded["card"] };

/** The sessions of the week as it goes, with those done that nobody had planned. */
export async function lived(store: Store, from?: string): Promise<Omit<Week, "items"> & { items: Lived[] }> {
  const found = await week(store, from);
  const entries = await noted(store, found);
  const planned = new Set(found.items.flatMap((x) => (x.id === null ? [] : [x.id])));
  const beside = entries.filter((e) => e.activity && !planned.has(e.planned_id ?? 0)).map((e): Lived => ({
    id: null, entry_id: e.id, title: e.name, type: e.type, start: e.day, end: e.day, told_on: e.day, time: e.time, state: "confirmed", silence: "done", card: e.card,
    content: "", exercises: [], aim: null, duration: null, why: "", adapted: false, measures: [], choices: [], chosen: null, instead_of: null, number: null, agreed: null, usual: null, note: false,
  }));
  return { ...found, items: [...found.items.filter((x) => !x.note).map((x) => ({ ...x, card: entries.find((e) => e.id === x.entry_id)?.card ?? [] })), ...beside] };
}
