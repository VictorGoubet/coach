import type { Morning } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { addDays } from "../time.ts";

/** How long an idea for the program waits to be talked about. */
const KEPT_DAYS = 14;

/** Whether it changed days, and all of them are still as it left them. */
async function untouched(store: Store, save: number): Promise<boolean> {
  const { changed, moved } = (await store.db.get<{ changed: number; moved: boolean | null }>(
    `SELECT count(*)::int AS changed, bool_or(EXISTS (SELECT 1 FROM change o JOIN save w ON w.id = o.save WHERE o.kind = c.kind AND o.ref = c.ref AND o.id > c.id AND NOT w.undone)) AS moved FROM change c WHERE c.save = ? AND c.kind = 'moment'`, save,
  ))!;
  return changed > 0 && !moved;
}

/** The review of today, when it was done. */
export async function morningOf(store: Store): Promise<Morning | null> {
  const today = await store.today();
  const [text, idea] = [(await store.notesOn("morning")).find((n) => n.title === today), (await store.notesOn("idea")).find((n) => n.title === today)];
  return text?.text ? { text: text.text, idea: idea?.text ?? "", save: text.save, undone: text.undone, can_undo: text.save !== null && !text.undone && (await untouched(store, text.save)) } : null;
}

/** What the last reviews would change in the program, from the latest. */
export async function ideas(store: Store): Promise<{ day: string; idea: string }[]> {
  const from = addDays(await store.today(), -KEPT_DAYS);
  return (await store.notesOn("idea")).filter((n) => !n.ended && n.title >= from).map((n) => ({ day: n.title, idea: n.text })).toReversed().slice(0, 3);
}
