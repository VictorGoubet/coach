import type { z } from "zod";
import type { Value } from "../data/db.ts";
import { type Choice, type Exercise, UserError, parseSave, plannedItem } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { sessionNamed } from "../data/vocabulary.ts";
import { addDays } from "../time.ts";
import { describeExercise } from "../training/exercises.ts";

const given = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

interface OldPlanned {
  title: string;
  type: string;
  start_day: string;
  end_day: string;
  time: string | null;
  content: string;
  exercises: Exercise[];
  silence: string;
  said: string | null;
  why: string;
  choices: Choice[];
  chosen: number | null;
  aim: string | null;
  duration: string | null;
  instead_of: string | null;
}

type PlannedInput = { id?: number | undefined } & Partial<z.output<typeof plannedItem>>;

/** One request can create the same session every week, or change several at once. */
export function spread(p: ReturnType<typeof parseSave>["planned"][number]): PlannedInput[] {
  if ("ids" in p) {
    const { ids, ...change } = p;
    return ids.map((id) => ({ id, ...change }));
  }
  if ("id" in p) return [p];
  const { repeat_weeks = 1, ...item } = p;
  return Array.from({ length: repeat_weeks }, (_, week) => ({
    ...item,
    start: addDays(item.start, 7 * week),
    ...(item.end ? { end: addDays(item.end, 7 * week) } : {}),
  }));
}

/** Those of these items said to be missed. */
export async function saidMissed(store: Store, ids: number[]): Promise<number[]> {
  const missed = (await store.db.all<{ id: number }>("SELECT id FROM planned WHERE said IN ('not_done', 'cancelled')")).map((p) => p.id);
  return ids.filter((id) => missed.includes(id));
}

/** A session cannot be missed and have its distance counted. */
export async function refuseContradictions(store: Store, plannedIds: number[]): Promise<void> {
  if (!plannedIds.length) return;
  const found = await store.db.get<{ planned_id: number; title: string }>(
    `SELECT e.planned_id, e.title FROM entry e JOIN planned p ON p.id = e.planned_id JOIN measure_value v ON v.entry_id = e.id
     WHERE e.planned_id IN (${plannedIds.map(() => "?").join(", ")}) AND e.replaced_by IS NULL AND p.said IN ('not_done', 'cancelled')
       AND v.measure_id IN (SELECT measure_id FROM measure_value WHERE planned_id = p.id)`,
    ...plannedIds,
  );
  if (found)
    throw new UserError(
      `Contradiction: planned item ${found.planned_id} is said to be not done or cancelled, but the entry "${found.title}" linked to it counts its volume. ` +
        `If the session took place, set said to null. If not, replace the entry (replaces) without these measures, or with planned_id set to null if it was something else.`,
    );
}

/** Under another name, it still takes the place of the session of the program it was: that one must not come back next to it. */
async function replaced(store: Store, title: string, input: PlannedInput, old: OldPlanned | undefined): Promise<string | null> {
  const sessions = (await store.agreedSessions()) ?? [];
  if (sessionNamed(sessions, title)) return null;
  if (input.instead_of) {
    const found = sessionNamed(sessions, input.instead_of);
    if (!found) throw new UserError(`The program has no session "${input.instead_of}". It has: ${sessions.map((s) => s.title).join(", ") || "none"}.`);
    return found.title;
  }
  return input.instead_of === null ? null : (old?.instead_of ?? (old && sessionNamed(sessions, old.title)?.title) ?? null);
}

export async function savePlanned(store: Store, input: PlannedInput): Promise<number> {
  let { id } = input;
  let old: OldPlanned | undefined;
  if (id !== undefined) {
    await store.mustExist("planned", id, "Planned item");
    old = await store.db.get<OldPlanned>("SELECT * FROM planned WHERE id = ?", id);
  }
  const start = (input.start ?? old?.start_day)!;
  // Moving the start alone moves a one-day item as a whole.
  const spans = old !== undefined && old.end_day !== old.start_day && old.end_day >= start;
  const end = input.end ?? (input.start && !spans ? input.start : old!.end_day);
  const title = (input.title ?? old?.title)!;
  if (end < start) throw new UserError(`"${title}" ends before it starts.`);
  const type = (input.type ?? old?.type)!;
  const choices = (input.choices === undefined ? old?.choices : input.choices) ?? [];
  const picked = input.choose === undefined ? undefined : choices[input.choose - 1];
  if (input.choose !== undefined && !picked) throw new UserError(`"${title}" has ${choices.length} choices: ${choices.map((c, i) => `${i + 1}, ${c.if}`).join("; ") || "none"}.`);
  // What was picked becomes the content of the day.
  const own = picked && !picked.rest ? { content: picked.content ?? (picked.exercises ? "" : picked.title), exercises: picked.exercises ?? [], measures: picked.measures ?? [], aim: picked.aim ?? null, duration: picked.duration ?? null } : {};
  const { content: words = old?.content, exercises: steps = old?.exercises, measures, aim = old?.aim ?? null, duration = old?.duration ?? null } = { ...own, ...given(input) };
  const [content, exercises] = [words ?? "", steps ?? []];
  const said = input.said !== undefined ? input.said : picked?.rest ? "cancelled" : picked && old?.said === "cancelled" ? null : (old?.said ?? null);
  const row: Value[] = [
    title, type, start, end,
    input.time === undefined ? (old?.time ?? null) : input.time,
    content,
    JSON.stringify(exercises),
    (input.silence ?? old?.silence)!,
    said,
    (input.why === undefined ? (picked?.rest ? picked.if : picked && old?.chosen && old.choices[old.chosen - 1]?.rest ? null : old?.why) : input.why) ?? "",
    JSON.stringify(choices),
    picked ? input.choose! : input.choices === undefined ? (old?.chosen ?? null) : null,
    aim, duration, await replaced(store, title, input, old),
  ];
  if (id === undefined)
    id = await store.insert(
      "INSERT INTO planned (title, type, start_day, end_day, time, content, exercises, silence, said, why, choices, chosen, aim, duration, instead_of, person_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ...row, store.personId,
    );
  else
    await store.db.all(
      "UPDATE planned SET title = ?, type = ?, start_day = ?, end_day = ?, time = ?, content = ?, exercises = ?, silence = ?, said = ?, why = ?, choices = ?, chosen = ?, aim = ?, duration = ?, instead_of = ? WHERE id = ?",
      ...row, id,
    );
  if (measures) await store.setValues("planned_id", id, measures);
  await store.index("planned", id, end, type, [title, row[9], aim, content, ...exercises.map(describeExercise), ...choices.map((c) => `${c.if}: ${c.title}`)].filter(Boolean).join("\n"));
  return id;
}
