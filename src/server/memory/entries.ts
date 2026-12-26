import { isDeepStrictEqual } from "node:util";
import { inOrder } from "../data/db.ts";
import type { Entry } from "../data/model.ts";
import { type Save, UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { DETAILS, sessionNamed, undecided, watchKey } from "../data/vocabulary.ts";
import { addDetails, type Detail } from "../sources/watch.ts";
import { noteExercises } from "../training/exercises.ts";
import { asLately, done } from "../training/program.ts";
import { eaten } from "./dishes.ts";

/** Two conversations, or a retry worded differently, must not record the same words twice. */
export async function refuseTwice(store: Store, messages: number[]): Promise<void> {
  for (const id of messages) {
    const known = await store.db.all<{ id: number; title: string }>(
      `SELECT e.id, e.title FROM message_link l JOIN entry e ON e.id = l.ref AND e.replaced_by IS NULL AND e.auto IS NULL
       WHERE l.message_id = ? AND l.kind = 'entry' ORDER BY e.id`,
      id,
    );
    if (known.length)
      throw new UserError(
        `Nothing was saved: message ${id} already gave ${known.map((e) => `entry ${e.id} "${e.title}"`).join(", ")}. ` +
          `To correct it, use replaces. To add something else, send again without ${id} in messages.`,
        409,
      );
  }
}

export async function saveEntry(store: Store, e: Save["entries"][number]): Promise<number> {
  const day = e.day ?? (await store.today());
  if (e.end_day && e.end_day < day) throw new UserError(`"${e.title}" ends before it starts.`);
  if (e.planned_id) await store.mustExist("planned", e.planned_id, "Planned item");
  let plannedId = e.planned_id;
  if (e.replaces) {
    await store.mustExist("entry", e.replaces, "Entry");
    const old = (await store.db.get<{ planned_id: number | null; replaced_by: number | null }>(
      "SELECT planned_id, replaced_by FROM entry WHERE id = ?", e.replaces,
    ))!;
    if (old.replaced_by) throw new UserError(`Entry ${e.replaces} was already replaced by ${old.replaced_by}. Correct that one.`);
    if (plannedId === undefined) plannedId = old.planned_id;
  }
  const served = e.dishes.length ? await eaten(store, e.dishes) : [];
  const told = new Set((await inOrder(e.measures, (m) => store.findMeasure(m.name, m.subject))).map((m) => m.id));
  const added = [];
  for (const m of served) if (!told.has((await store.findMeasure(m.name, m.subject)).id)) added.push(m);
  const id = await store.insert(
    `INSERT INTO entry (person_id, type, title, day, end_day, time, text, data, estimated, planned_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    store.personId, e.type, e.title, day, e.end_day ?? null, e.time ?? null, e.text ?? "", JSON.stringify({ ...e.data, ...(e.dishes.length ? { dishes: e.dishes } : {}) }),
    e.estimated ?? added.length > 0, plannedId ?? null, store.now().toISOString(),
  );
  await store.setValues("entry_id", id, [...e.measures, ...added]);
  await store.index("entry", id, day, e.type, [e.title, e.text, ...e.dishes.map((d) => d.name)].filter(Boolean).join("\n"));
  if (e.replaces) await supersede(store, e.replaces, id);
  return id;
}

/** The exercises of the session, as told: they take the place of what a watch recognised. */
export async function noteAsPlanned(store: Store, id: number, { as_planned, except, measures, title }: Save["entries"][number]): Promise<{ entry_id: number; exercises: string[] } | undefined> {
  if (!as_planned) return undefined;
  const { planned_id, day } = (await store.db.get<{ planned_id: number | null; day: string }>("SELECT planned_id, day FROM entry WHERE id = ?", id))!;
  const [planned] = planned_id === null ? [] : await store.plannedById([planned_id]);
  if (planned && undecided(planned)) throw new UserError(`"${planned.title}" has several ways to go: say which one it was with \`choose\`, in the planned item.`);
  const agreed = sessionNamed(await store.agreedSessions(), planned?.title ?? title);
  const session = planned ?? agreed;
  if (!session) throw new UserError(`"${title}": nothing planned to go by. Give its planned_id, or the title of a session of the program.`);
  for (const m of measures)
    if (DETAILS.includes(watchKey(await store.findMeasure(m.name, m.subject)))) throw new UserError(`"${title}": with \`as_planned\`, the figures of an exercise go in \`except\`, not in \`measures\`.`);
  const exercises = done(agreed && isDeepStrictEqual(session.exercises, agreed.exercises) ? await asLately(store, agreed.title, day) : (session.exercises ?? []), except);
  return exercises.length ? { entry_id: id, exercises: await noteExercises(store, id, exercises) } : undefined;
}

async function supersede(store: Store, old: number, id: number): Promise<void> {
  await store.db.all("UPDATE entry SET replaced_by = ? WHERE id = ?", id, old);
  const known = (await store.measures()).map((m) => ({ id: m.id, key: watchKey(m) }));
  const felt = known.filter((m) => m.key === "all_out" || m.key === "felt_effort").map((m) => m.id);
  if (felt.length) await addDetails(store, id, await store.db.all<Detail>(`SELECT measure_id, value, guessed FROM measure_value WHERE entry_id = ? AND measure_id IN (${felt.join(", ")})`, old));
  const details = new Set(known.filter((m) => DETAILS.includes(m.key)).map((m) => m.id));
  const checked = await store.db.get("SELECT 1 FROM entry WHERE id = ? AND data->>'checked' IS NOT NULL", id);
  if (details.size && !checked) {
    const values = await store.db.all<Detail>("SELECT measure_id, value, guessed FROM measure_value WHERE entry_id = ? ORDER BY id", old);
    await addDetails(store, id, values.filter((v) => details.has(v.measure_id)));
  }
  const { data } = (await store.db.get<{ data: Entry["data"] }>("SELECT data FROM entry WHERE id = ?", old))!;
  const kept = Object.fromEntries(["checked", "gear"].filter((k) => k in data).map((k) => [k, data[k]]));
  await store.db.all("UPDATE entry SET data = ?::jsonb || data WHERE id = ?", JSON.stringify(kept), id);
  await store.db.all("UPDATE photo SET entry_id = ? WHERE entry_id = ?", id, old);
  await store.db.all(
    `INSERT INTO message_link SELECT message_id, 'entry', ?::int FROM message_link WHERE kind = 'entry' AND ref = ?
     ON CONFLICT DO NOTHING`,
    id, old,
  );
  await store.unindex("entry", old);
}

/** The coach filed these activities: what it wrote takes the place of what the source had put in the journal, and answers the same planned session unless it said none. */
export async function settleActivities(store: Store, messages: number[], nothing: number[], written: number[], unplanned: Set<number>): Promise<void> {
  if (!messages.length && !nothing.length) return;
  const days = new Map<number, string>();
  for (const id of written) days.set(id, (await store.db.get<{ day: string }>("SELECT day FROM entry WHERE id = ?", id))!.day);
  const automatic = (id: number) =>
    store.db.all<{ id: number; day: string }>(
      "SELECT e.id, e.day FROM message_link l JOIN entry e ON e.id = l.ref WHERE l.message_id = ? AND l.kind = 'entry' AND e.auto IS NOT NULL AND e.replaced_by IS NULL", id,
    );
  const free = [...written];
  for (const message of messages)
    for (const { id, day } of await automatic(message)) {
      const by = free.find((w) => days.get(w) === day) ?? free[0] ?? written[0];
      if (by === undefined) await store.db.all("UPDATE entry SET auto = 'activity' WHERE id = ?", id);
      else {
        await supersede(store, id, by);
        if (!unplanned.has(by)) await store.db.all("UPDATE entry SET planned_id = coalesce(planned_id, (SELECT planned_id FROM entry WHERE id = ?)) WHERE id = ?", id, by);
        if (free.includes(by)) free.splice(free.indexOf(by), 1);
      }
    }
  for (const message of nothing)
    for (const { id } of await automatic(message)) {
      await store.db.all("DELETE FROM message_link WHERE kind = 'entry' AND ref = ?", id);
      await store.unindex("entry", id);
      await store.db.all("DELETE FROM entry WHERE id = ?", id);
    }
}
