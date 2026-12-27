import { isDeepStrictEqual } from "node:util";
import { inOrder } from "../data/db.ts";
import type { Morning } from "../data/model.ts";
import { type Save, UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { addDays } from "../time.ts";
import { savePlanned } from "./planned.ts";

/** How long an idea for the program waits to be talked about. */
const KEPT_DAYS = 14;

const FIELDS = `p.id, p.title, p.type, p.start_day AS start, p.end_day AS "end", p.time, p.content, p.exercises, p.silence, p.said, p.why, p.choices, p.chosen, p.aim, p.duration, p.instead_of`;
type Item = { id: number; chosen: number | null } & Omit<Parameters<typeof savePlanned>[1], "id">;
interface Row {
  day: string;
  text: string;
  idea: string;
  before: Item[];
  after: Item[];
  undone: boolean;
}

/** What is planned from today, exactly as it stands. */
const ahead = async (store: Store): Promise<Item[]> =>
  store.db.all<Item>(
    `SELECT ${FIELDS}, coalesce((SELECT json_agg(json_strip_nulls(json_build_object('name', m.name, 'subject', m.subject, 'value', v.value, 'low', v.low, 'high', v.high, 'group', v.series)) ORDER BY v.id)
       FROM measure_value v JOIN measure m ON m.id = v.measure_id WHERE v.planned_id = p.id), '[]') AS measures
     FROM planned p WHERE p.person_id = ? AND p.end_day >= ? ORDER BY p.id`, store.personId, await store.today(),
  );
const rowOf = async (store: Store) => store.db.get<Row>("SELECT day, text, idea, before, after, undone FROM morning WHERE person_id = ? AND day = ?", store.personId, await store.today());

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
  return text ? { text: text.text, idea: idea?.text ?? "", undone: text.undone, can_undo: text.save !== null && !text.undone && (await untouched(store, text.save)) } : null;
}

/** What the last reviews would change in the program, from the latest. */
export async function ideas(store: Store): Promise<{ day: string; idea: string }[]> {
  const from = addDays(await store.today(), -KEPT_DAYS);
  return (await store.notesOn("idea")).filter((n) => !n.ended && n.title >= from).map((n) => ({ day: n.title, idea: n.text })).toReversed().slice(0, 3);
}

/** To call before anything else is saved: what comes next ends the review, once what it changed is known. */
export async function startMorning(store: Store, { morning, program, adjust }: Save): Promise<() => Promise<void>> {
  if (!morning) return async () => {};
  const today = await store.today();
  if ("undo" in morning) {
    await undo(store);
    return async () => {};
  }
  const done = await rowOf(store);
  if (done) throw new UserError(`The review of today is already done: "${done.text}". Nothing was saved. If something new came up since, send this again without \`morning\`.`);
  if (program || adjust.some((a) => a.session !== undefined))
    throw new UserError("The review of the morning changes days, never the program: put what you would change in its `idea`, and change it in another save once they agreed.");
  const before = await ahead(store);
  return async () => {
    const same = (p: Item) => before.some((x) => isDeepStrictEqual(x, p));
    const after = (await ahead(store)).filter((p) => !same(p));
    const changed = new Set(after.map((p) => p.id));
    await store.db.all("DELETE FROM morning WHERE person_id = ? AND day < ?", store.personId, addDays(today, -KEPT_DAYS));
    await store.db.all(
      "INSERT INTO morning (person_id, day, at, text, idea, before, after) VALUES (?, ?, ?, ?, ?, ?, ?)",
      store.personId, today, store.now().toISOString(), morning.text, morning.idea, JSON.stringify(before.filter((p) => changed.has(p.id))), JSON.stringify(after),
    );
  };
}

async function undo(store: Store): Promise<void> {
  const row = await rowOf(store);
  if (!row || !(await untouched(store, row))) throw new UserError("What the review of today changed cannot be put back: nothing was changed, or it moved again since.");
  const known = new Set(row.before.map((p) => p.id));
  for (const { id } of row.after)
    if (!known.has(id)) {
      await store.db.all("DELETE FROM message_link WHERE kind = 'planned' AND ref = ?", id);
      await store.unindex("planned", id);
      await store.db.all("DELETE FROM planned WHERE id = ?", id);
    }
  await inOrder(row.before, async ({ chosen, ...p }) => {
    await savePlanned(store, p);
    await store.db.all("UPDATE planned SET chosen = ? WHERE id = ?", chosen, p.id);
  });
  await store.db.all("UPDATE morning SET undone = true WHERE person_id = ? AND day = ?", store.personId, row.day);
}
