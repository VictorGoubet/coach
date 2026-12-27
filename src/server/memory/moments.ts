import { LAID, type MomentRow, doneOn, rootsOf } from "../data/moments.ts";
import { type Exercise, UserError } from "../data/schemas.ts";
import { normal, undecided } from "../data/vocabulary.ts";
import { addDays, weekStart } from "../time.ts";
import { noteExercises } from "../training/exercises.ts";
import { optionsOf, same } from "../training/names.ts";
import { adjusted, asLately, done } from "../training/program.ts";
import { isDeepStrictEqual } from "node:util";
import { type Db, inOrder } from "../data/db.ts";
import { addUp, dishesOf, putDay, putDetail, putDish, putFigures } from "./figures.ts";
import { type Detail, MOMENT_KINDS, type MomentInput, type MomentKind, type StepChange } from "./grammar.ts";
import { type Write, add, erase, log, put, set } from "./history.ts";
import { exercise, known, named, putTags, tell } from "./names.ts";
import { agreedRoutine, sessionOn } from "./routines.ts";

type Row = Omit<MomentRow, "name" | "as_is" | "laid" | "on_day" | "state" | "figures" | "steps" | "tags" | "seen"> & { title: string | null };
export interface Saved {
  id: number;
  title: string;
  /** The ways it can go, to choose one later. */
  options?: number[];
  /** The sessions it covers may have to change. */
  unsettled: boolean;
}

const rowOf = async (w: Write, id: number): Promise<Row> => {
  const row = await w.db.get<Row>("SELECT id, type, routine, title, start_day, end_day, done_on, time, status, planned, optional, aim, how, text, why, one_of, condition, effect, back_on, ask FROM moment WHERE id = ?", id);
  if (!row) throw new UserError(`Moment ${id} does not exist.`, 404);
  return row;
};
const kindIn = (m: object) => MOMENT_KINDS.find((k) => k in m);
const nameOf = async (w: Write, m: Pick<Row, "title" | "routine" | "type">) => m.title ?? (await w.store.routines()).find((r) => r.id === m.routine)?.title ?? (await known(w)).get(m.type).name;

/** Those of one line of the key `moments`: the same every week, or several changed at once. */
export async function saveMoment(w: Write, input: MomentInput & { ids?: number[] | undefined }): Promise<Saved[]> {
  const { ids, repeat_weeks = 1, ...one } = input;
  if (ids) return inOrder(ids, (id) => saveOne(w, { ...one, id }));
  if (repeat_weeks === 1) return [await saveOne(w, one)];
  const start = one.start ?? one.day ?? w.today;
  return inOrder(Array.from({ length: repeat_weeks }, (_, i) => 7 * i), (days) => saveOne(w, { ...one, day: undefined, start: addDays(start, days), ...(one.end ? { end: addDays(one.end, days) } : {}) }));
}

/** It only changes what is still ahead: a day of the program moved, lighter, or out of the week. */
export async function isAhead(w: Write, { id, ids, ...m }: MomentInput & { ids?: number[] | undefined }): Promise<boolean> {
  if (m.event || m.of || m.as_planned || m.absorb || m.detach || m.checked || m.status === "done" || m.status === "missed") return false;
  const all = ids ?? (id === undefined ? [] : [id]);
  if (!all.length) return (m.start ?? m.day ?? w.today) >= w.today && (m.status !== undefined || (m.start ?? m.day ?? w.today) > w.today);
  const labels = await known(w);
  const rows = await inOrder(all, (one) => rowOf(w, one));
  return rows.every((r) => r.status !== "done" && labels.get(r.type).kind !== "event" && (r.end_day ?? r.start_day) >= w.today);
}

async function saveOne(w: Write, input: MomentInput): Promise<Saved> {
  if (input.id === undefined) {
    const free = await freePlace(w, input);
    if (free !== undefined) return saveOne(w, { ...input, id: free, ...(saidDone(w, input) ? { status: "done", ...(input.start === undefined ? { day: input.day ?? w.today } : {}) } : {}) });
  }
  if (input.remove) {
    const row = await rowOf(w, input.id!);
    await takeOut(w, row);
    await w.db.all("UPDATE seen SET sorted = true WHERE uid IN (SELECT jsonb_array_elements_text(was->'seen') FROM change WHERE save = ? AND kind = 'moment' AND ref = ?)", w.id, row.id);
    return { id: row.id, title: await nameOf(w, row), unsettled: false };
  }
  const old = input.id === undefined ? undefined : await rowOf(w, input.id);
  if (old) await log(w, "moment", old.id);
  if (input.choose) {
    const { choose: _choose, ...told } = input;
    const chosen = await choose(w, old!);
    return Object.keys(told).length > 1 ? saveOne(w, { ...told, id: chosen.id }) : chosen;
  }
  // Said to be one of the program: it takes the place left for it.
  const place = old && !old.planned && input.routine ? await freePlace(w, { day: old.done_on ?? old.start_day, status: "done", ...input }) : undefined;
  const absorbed = [...(input.absorb ?? []), ...(place === undefined ? [] : [place])];
  for (const id of absorbed) await absorb(w, old!.id, id);
  if (input.detach) await detach(w, old!);

  const row = await rowFor(w, input, old && (absorbed.length || input.detach) ? await rowOf(w, old.id) : old);
  const id = old ? old.id : await add(w, "moment", row);
  if (old) await set(w, "moment", id, row);
  if (old) await w.db.all("UPDATE seen SET sorted = true WHERE moment = ?", id);
  const kind = (await known(w)).get(row.type).kind as MomentKind;
  await putContent(w, id, input, { row, old, kind });
  const options = input.choices === undefined ? undefined : await putChoices(w, id, row, input.choices);
  await refuseContradiction(w, id, row);
  if (row.status === "planned" && kind === "activity" && !(options?.length)) await noVolume(w, id);
  return { id, title: await nameOf(w, row), ...(options?.length ? { options } : {}), unsettled: kind === "event" && (await moved(w, id, row, old)) };
}

/** Silence would count it for one session and no time at all. */
async function noVolume(w: Write, id: number): Promise<void> {
  const empty = await w.db.get<{ title: string }>(
    `SELECT coalesce(m.title, r.title, l.name) AS title FROM moment m JOIN label l ON l.id = m.type LEFT JOIN routine r ON r.id = m.routine
     WHERE m.id = ? AND NOT m.optional AND l.code IS DISTINCT FROM 'rest' AND NOT EXISTS (SELECT 1 FROM value v WHERE v.trust = 'planned' AND (v.moment = m.id OR (v.routine = r.id AND m.title IS NULL))) AND NOT EXISTS (SELECT 1 FROM moment o WHERE o.one_of = m.id)`, id,
  );
  if (empty) tell(w, "planned_without_a_duration", empty.title);
}

/** Without a word of its status, what is new took place, unless its day is still ahead. */
const saidDone = (w: Write, { status, start, day }: MomentInput) => (status ?? ((start ?? day ?? w.today) > w.today ? "planned" : "done")) === "done";

/** A session of the program said without its number: the one a watch already filled that day, or its closest place still free that week. What is still to come only takes one nobody touched. */
async function freePlace(w: Write, input: MomentInput): Promise<number | undefined> {
  const [day, kind] = [input.start ?? input.day ?? w.today, kindIn(input) ?? "activity"];
  const status = saidDone(w, input) ? "done" : (input.status ?? "planned");
  const agreed = kind !== "activity" ? undefined : input.routine ? await agreedRoutine(w, input.routine, day) : input.title && input.routine === undefined ? await sessionOn(w, input.title, day) : undefined;
  if (!agreed) return undefined;
  const [monday, all] = [weekStart(day), await w.store.routines()];
  const root = rootsOf(all);
  const versions = all.filter((r) => root(r.id) === root(agreed.id)).map((r) => r.id);
  if (status === "done") {
    const filled = (await w.store.entries(day, day)).find((e) => e.planned && e.auto);
    const mine = filled && (await w.db.get<{ id: number }>(`SELECT id FROM moment WHERE id = ? AND routine IN (${versions.join(", ")})`, filled.id));
    if (mine) return mine.id;
  }
  const found = await w.db.get<{ id: number; start_day: string; far: number }>(
    `SELECT m.id, m.start_day, CASE WHEN ? BETWEEN m.start_day AND m.end_day THEN 0 ELSE abs(m.start_day::date - ?::date) END AS far FROM moment m
     WHERE m.routine IN (${versions.join(", ")}) AND m.title IS NULL AND m.status = 'planned' AND m.one_of IS NULL AND m.start_day >= ? AND m.end_day <= ? ${status === "planned" || status === "cancelled" ? `AND ${LAID}` : ""}
     ORDER BY far, m.end_day > m.start_day, m.start_day, m.id LIMIT 1`, day, day, monday, addDays(monday, 6),
  );
  if (found && found.far > 0) tell(w, "took_the_place_of", { moment: found.id, was_on: found.start_day });
  return found?.id;
}

/** A session of the program would come back: it stays, empty and out of the week. */
async function takeOut(w: Write, row: Row): Promise<void> {
  const laid = await w.db.get("SELECT 1 FROM moment WHERE id = ? AND slot IS NOT NULL", row.id);
  await log(w, "moment", row.id);
  await dropChoices(w, row.id);
  if (!laid) return erase(w, "moment", row.id);
  for (const table of ["seen", "photo"]) await w.db.all(`UPDATE ${table} SET moment = NULL WHERE moment = ?`, row.id);
  await emptied(w.db, row.id);
}
const dropChoices = async (w: Write, head: number) => { for (const { id } of await w.db.all<{ id: number }>("SELECT id FROM moment WHERE one_of = ? ORDER BY id", head)) await erase(w, "moment", id); };
/** Its place in the week, without what it said. */
export async function emptied(db: Db, id: number): Promise<void> {
  for (const table of ["value", "step", "tag"]) await db.all(`DELETE FROM ${table} WHERE moment = ?`, id);
  await db.all("UPDATE moment SET title = NULL, done_on = NULL, time = NULL, status = 'cancelled', aim = NULL, how = NULL, text = '', why = '', back_on = NULL, ask = '' WHERE id = ?", id);
}

/** The row of a moment, new or changed. */
async function rowFor(w: Write, input: MomentInput, old: Row | undefined): Promise<Omit<Row, "id" | "one_of" | "condition">> {
  const labels = await known(w);
  const kind = kindIn(input) ?? (old && (labels.get(old.type).kind as MomentKind)) ?? "activity";
  const event = kind === "event";
  const days = daysOf(w, input, old, event);
  const agreed = await followed(w, input, old, days.start_day, kind);
  const type = kindIn(input) ? (await named(w, kind, input[kind]!)).id : (old?.type ?? agreed.type!);
  const status = input.status ?? (old ? (old.status === "unsorted" || (old.status === "planned" && !event && tells(w, input, old)) ? "done" : old.status) : event || days.start_day > w.today ? "planned" : "done");
  const row = {
    type, routine: agreed.routine, title: agreed.title, ...days, done_on: days.done_on, time: input.time === undefined ? (old?.time ?? null) : input.time, status,
    planned: old?.planned ?? ((status !== "done" || agreed.routine !== null) && !event), optional: input.optional ?? old?.optional ?? agreed.optional ?? false,
    aim: input.aim === undefined ? (old?.aim ?? null) : input.aim, how: input.how === undefined ? (old?.how ?? null) : input.how, text: input.text ?? old?.text ?? "",
    why: input.why === undefined ? (old?.why ?? "") : (input.why ?? ""), effect: input.effect === undefined ? (old?.effect ?? null) : input.effect,
    back_on: input.back_on === undefined ? (old?.back_on ?? null) : input.back_on, ask: input.ask ?? old?.ask ?? "",
  };
  if (row.end_day !== null && row.end_day < row.start_day) throw new UserError(`"${await nameOf(w, row)}" ends before it starts.`);
  return row;
}

/** Its figures say what was done, and not what to expect of a day still ahead. */
function tells(w: Write, { figures, of, as_planned, day, start }: MomentInput, { start_day }: Pick<Row, "start_day">): boolean {
  const said = day ?? start;
  return of || as_planned ? said === undefined || said <= w.today : figures !== undefined && (said ?? start_day) <= w.today;
}

/** When it takes place. What was planned keeps its days, and the one it was done on. */
function daysOf(w: Write, input: MomentInput, old: Row | undefined, event: boolean): Pick<Row, "start_day" | "end_day" | "done_on"> {
  if (!old) {
    const start_day = input.start ?? input.day ?? w.today;
    const days = { start_day, end_day: input.end === undefined ? start_day : input.end };
    return { ...days, done_on: !event && input.start !== undefined && input.day !== undefined ? doneOn(days, input.day) : null };
  }
  const { start_day, end_day, done_on } = old;
  // The day of a figure told of something that lasts.
  const point = event && input.day !== undefined && (input.of ?? input.figures) !== undefined;
  const tookPlace = old.planned && (input.status === "done" || (input.status === undefined && (old.status === "done" || tells(w, input, old))));
  if (input.day !== undefined && !point) return tookPlace ? { start_day, end_day, done_on: doneOn(old, input.day) } : { start_day: input.day, end_day: input.day, done_on: null };
  const start = input.start ?? start_day;
  // Moving the start alone moves what takes one day as a whole.
  const end = input.end !== undefined ? input.end : input.start === undefined || end_day === null ? end_day : end_day === start_day || end_day < start ? start : end_day;
  if (input.start !== undefined || (input.status ?? "done") !== "done") return { start_day: start, end_day: end, done_on: null };
  // Free within the week, or ahead of its day, it took place the day they say so.
  const now = tookPlace && done_on === null && end !== null && w.today <= end;
  return { start_day: start, end_day: end, done_on: now ? doneOn({ start_day: start, end_day: end }, w.today) : done_on };
}

/** The session of the program it is, or takes the place of, and the title it has of its own. */
async function followed(w: Write, input: MomentInput, old: Row | undefined, day: string, kind: MomentKind): Promise<{ routine: number | null; title: string | null; type?: number; optional?: boolean }> {
  if (kind !== "activity" && input.routine === undefined) return { routine: old?.routine ?? null, title: input.title === undefined ? (old?.title ?? null) : input.title };
  const before = old?.routine == null ? undefined : (await w.store.routines()).find((r) => r.id === old.routine);
  if (input.routine === null) return { routine: null, title: input.title ?? old?.title ?? before?.title ?? null };
  const said = input.routine ? await agreedRoutine(w, input.routine, day) : input.title ? await sessionOn(w, input.title, day) : undefined;
  const routine = said ?? before;
  const title = input.title === undefined ? (old?.title ?? null) : input.title;
  const same = routine !== undefined && title !== null && normal(title) === normal(routine.title);
  return { routine: routine?.id ?? null, title: same ? null : title, ...(routine ? { type: routine.type, optional: routine.optional } : {}) };
}

interface Context {
  row: Omit<Row, "id" | "one_of" | "condition">;
  old: Row | undefined;
  kind: MomentKind;
}
async function putContent(w: Write, id: number, input: MomentInput, { row, old, kind }: Context): Promise<void> {
  const ahead = row.status === "planned" && kind !== "event";
  if (input.steps !== undefined) await putSteps(w, id, input.steps, input);
  if (input.planned === null) await w.db.all("DELETE FROM value WHERE moment = ? AND trust = 'planned'", id);
  else if (input.planned) await putFigures(w, { moment: id }, input.planned, "planned");
  if (input.figures && ahead) await putFigures(w, { moment: id }, input.figures, "planned");
  const day = kind === "event" ? (input.day ?? (row.end_day !== null && row.end_day < w.today ? row.end_day : row.start_day > w.today ? row.start_day : w.today)) : null;
  if (input.figures && !ahead && kind !== "meal") await putFigures(w, { moment: id, day }, input.figures, "told");
  if (input.as_planned) await asPlanned(w, id, input.of ?? {}, row);
  else if (kind === "meal" && !ahead) {
    const before = await dishesOf(w, id);
    for (const [name, detail] of Object.entries(input.of ?? {})) await putDish(w, id, name, detail);
    if (input.figures) await putFigures(w, { moment: id }, input.figures, "told");
    if (input.of) await addUp(w, id, before);
  } else {
    const usual = kind === "activity" ? "exercise" : kind === "meal" ? "dish" : "place";
    if (input.of && ahead) throw new UserError(`"${await nameOf(w, row)}" is not done yet: what is expected of an exercise goes in \`steps\`, and the figures of the whole in \`planned\`.`);
    const said = new Map<number, string>();
    for (const [name, detail] of Object.entries(input.of ?? {})) {
      const of = await putDetail(w, { moment: id, day }, name, detail, usual);
      if (said.has(of.id)) throw new UserError(`"${said.get(of.id)}" and "${name}" are two names of the same thing: give its figures once.`);
      said.set(of.id, name);
      if (of.kind === "exercise") await checked(w, id);
    }
  }
  if (input.checked) {
    await w.db.all("UPDATE value SET trust = 'told' WHERE moment = ? AND trust = 'guessed'", id);
    await checked(w, id);
  }
  if (input.tags) await putTags(w, "moment", id, input.tags);
  if (input.whole_day !== undefined) await putDay(w, "told", old?.done_on ?? row.start_day, input.whole_day === null ? null : input.whole_day ? 100 : 50);
}

/** They said what these exercises were: a watch no longer adds to them. */
const checked = (w: Write, moment: number) => w.db.all(`UPDATE seen SET data = data || '{"checked": true}' WHERE moment = ?`, moment);

/** The exercises of one day. A change of one starts from those of the program, whose words come along. */
async function putSteps(w: Write, id: number, steps: Exercise[] | Record<string, StepChange | null> | null, given: MomentInput): Promise<void> {
  if (steps === null) return void (await w.db.all("DELETE FROM step WHERE moment = ?", id));
  const [item] = await w.store.plannedById([id]);
  if (item && undecided(item)) throw new UserError(`"${item.title}" has several ways to go. Choose one first, or change its \`choices\`.`);
  const routine = (await w.db.get<{ routine: number | null }>("SELECT routine FROM moment WHERE id = ? AND title IS NULL", id))?.routine;
  const agreed = routine ? (await w.store.routines()).find((r) => r.id === routine) : undefined;
  const list = Array.isArray(steps) ? steps : adjusted(item!.exercises, steps);
  // Those of the program are not its own.
  if (agreed && isDeepStrictEqual(list, (await w.store.sessionOf(agreed)).exercises ?? [])) return void (await w.db.all("DELETE FROM step WHERE moment = ?", id));
  // None at all is not the same as those of the program.
  if (!list.length && agreed?.steps.length) await set(w, "moment", id, { title: agreed.title, how: item!.content || null, aim: item!.aim });
  else if (agreed && !Array.isArray(steps)) {
    await set(w, "moment", id, { ...(given.how === undefined ? { how: item!.content || null } : {}), ...(given.aim === undefined ? { aim: item!.aim } : {}) });
    if (!(await w.db.get("SELECT 1 FROM value WHERE moment = ? AND trust = 'planned' LIMIT 1", id))) await copyValues(w, { routine: agreed.id }, id);
  }
  await writeSteps(w, "moment", id, list);
}
export async function writeSteps(w: Write, owner: "moment" | "routine", id: number, list: Exercise[]): Promise<void> {
  await w.db.all(`DELETE FROM step WHERE ${owner} = ?`, id);
  for (const [rank, { or = [], ...first }] of list.entries())
    for (const [choice, o] of [first, ...or.map((x) => (typeof x === "string" ? { name: x } : x))].entries()) {
      const { name, ...dose } = o;
      await put(w, "step", { [owner]: id, rank, choice, thing: (await exercise(w, name, dose.gear)).id, dose });
    }
}
export const copyValues = (w: Write, from: { routine: number } | { moment: number }, moment: number) => {
  const [[owner, id]] = Object.entries(from) as [[string, number]];
  return w.db.all(`INSERT INTO value (measure, of, moment, part, value, low, high, trust) SELECT measure, of, ?::int, part, value, low, high, trust FROM value WHERE ${owner} = ? AND trust = 'planned' ORDER BY id`, moment, id);
};

/** What is said of an exercise the way a session writes it. The rest is figures of its own. */
const DOSE = ["sets", "reps", "load", "gear", "instead_of"];
/** The exercises of the session, as told: they take the place of what a watch recognised. */
async function asPlanned(w: Write, id: number, of: Record<string, Detail | Detail[] | null>, row: Context["row"]): Promise<void> {
  const [item] = await w.store.plannedById([id]);
  const title = await nameOf(w, row);
  if (item && undecided(item)) throw new UserError(`"${title}" has several ways to go: say which one it was first, with \`choose\` on that one.`);
  const agreed = (await w.store.routines()).find((r) => r.id === row.routine);
  if (!item && !agreed) throw new UserError(`"${title}": nothing planned to go by. Give the \`id\` of what was planned, or the \`routine\` of the program it was.`);
  const session = item?.exercises ?? (await w.store.sessionOf(agreed!)).exercises ?? [];
  const usual = agreed && (await w.store.versionsOf(agreed.title))[0]?.session.exercises;
  const except: Record<string, StepChange | null> = {};
  const apart: [string, Detail | Detail[]][] = [];
  for (const [name, detail] of Object.entries(of)) {
    const [dose, rest] = Array.isArray(detail) ? [null, detail] : [detail, detail && (Object.fromEntries(Object.entries(detail).filter(([k]) => !DOSE.includes(k))) as Detail)];
    except[name] = dose && (Object.fromEntries(Object.entries(dose).filter(([k]) => DOSE.includes(k))) as StepChange);
    if (rest && Object.keys(rest).length) apart.push([name, rest]);
  }
  const known = session.flatMap(optionsOf).map((o) => o.name);
  const exceptions = Object.fromEntries(Object.entries(except).filter(([name, change]) => change !== null || !Array.isArray(of[name]) || known.some((k) => same(k, name))));
  const exercises = done(agreed && isDeepStrictEqual(session, usual) ? await asLately(w.store, agreed.title, row.done_on ?? row.end_day ?? row.start_day) : session, exceptions);
  if (!exercises.length && !apart.length) return;
  const noted = await noteExercises(w, id, exercises);
  for (const [name, detail] of apart) await putDetail(w, { moment: id }, name, detail, "exercise");
  await checked(w, id);
  tell(w, "noted_as_planned", { moment: id, exercises: [...noted, ...apart.filter(([, d]) => Array.isArray(d)).map(([name, sets]) => `${name}, ${sets.length} different sets`)] });
}

/** The ways a day can go, in place of those of before. */
async function putChoices(w: Write, head: number, row: Context["row"], choices: MomentInput["choices"]): Promise<number[]> {
  await dropChoices(w, head);
  return inOrder(choices ?? [], async ({ if: condition, ...option }) => {
    const kind = kindIn(option);
    const agreed = option.routine ? await agreedRoutine(w, option.routine, row.start_day) : undefined;
    const type = kind ? (await named(w, kind, option[kind]!)).id : (agreed?.type ?? row.type);
    const id = await add(w, "moment", {
      type, routine: agreed?.id ?? null, title: option.title ?? null, start_day: row.start_day, end_day: row.end_day, time: row.time, status: "planned", planned: true, aim: option.aim ?? null, how: option.how ?? null, one_of: head, condition,
    });
    if (option.steps) await writeSteps(w, "moment", id, Array.isArray(option.steps) ? option.steps : adjusted(await usualOf(w, agreed?.id ?? row.routine, option.title), option.steps));
    for (const figures of [option.planned, option.figures]) if (figures) await putFigures(w, { moment: id }, figures, "planned");
    return id;
  });
}

/** The exercises a way to go starts from, when it only says what changes. */
async function usualOf(w: Write, routine: number | null, title: string | null | undefined): Promise<Exercise[]> {
  const agreed = (await w.store.routines()).find((r) => r.id === routine);
  if (!agreed) throw new UserError(`"${title ?? "This way to go"}" follows no session of the program: give its whole list of \`steps\`, or the \`routine\` they change.`);
  return (await w.store.sessionOf(agreed)).exercises ?? [];
}

/** What was picked becomes the content of the day. A rest takes it out of the week. They can change their mind. */
async function choose(w: Write, option: Row): Promise<Saved> {
  const head = option.one_of === null ? undefined : await rowOf(w, option.one_of);
  if (!head) throw new UserError(`Moment ${option.id} is not one of several ways to go: \`choose\` goes on the one they took.`);
  const labels = await known(w);
  const all = await w.db.all<{ id: number; type: number; status: string }>("SELECT id, type, status FROM moment WHERE one_of = ? ORDER BY id", head.id);
  const rested = all.some((o) => o.status === "done" && labels.get(o.type).code === "rest");
  for (const o of all) await set(w, "moment", o.id, { status: o.id === option.id ? "done" : "cancelled" });
  const saved = { id: head.id, title: await nameOf(w, head), unsettled: false };
  if (labels.get(option.type).code === "rest") {
    await set(w, "moment", head.id, { status: "cancelled", why: option.condition });
    return saved;
  }
  const agreed = option.title === null ? (await w.store.routines()).find((r) => r.id === option.routine) : undefined;
  await log(w, "moment", head.id);
  for (const table of ["step", "value"]) await w.db.all(`DELETE FROM ${table} WHERE moment = ? ${table === "value" ? "AND trust = 'planned'" : ""}`, head.id);
  const from = (await w.db.get("SELECT 1 FROM step WHERE moment = ?", option.id)) || !agreed ? ["moment", option.id] : ["routine", agreed.id];
  await w.db.all(`INSERT INTO step (moment, rank, choice, thing, dose) SELECT ?::int, rank, choice, thing, dose FROM step WHERE ${from[0]} = ? ORDER BY id`, head.id, from[1]!);
  await copyValues(w, { moment: option.id }, head.id);
  const steps = await w.db.get("SELECT 1 FROM step WHERE moment = ? LIMIT 1", head.id);
  await set(w, "moment", head.id, {
    type: option.type, how: option.how ?? agreed?.how ?? (steps ? null : option.title), aim: option.aim ?? agreed?.aim ?? null, status: head.status === "cancelled" ? "planned" : head.status, ...(rested ? { why: "" } : {}),
  });
  return saved;
}

/** What they said, then what a watch measured, what is a guess, and what a watch thought it saw. */
const SURE = (v: string) => `array_position(ARRAY['guessed', 'estimated', 'measured', 'told'], ${v}.trust)`;
/** Two moments that are the same thing become one. */
async function absorb(w: Write, into: number, from: number): Promise<void> {
  if (from === into) throw new UserError("A moment cannot absorb itself.");
  const [kept, other] = [await rowOf(w, into), await rowOf(w, from)];
  const slot = (await w.db.get<{ slot: string | null }>("SELECT slot FROM moment WHERE id = ? AND NOT EXISTS (SELECT 1 FROM moment WHERE id = ? AND slot IS NOT NULL)", from, into))?.slot;
  await log(w, "moment", from);
  await w.db.all("DELETE FROM value WHERE moment = ? AND trust = 'planned'", from);
  // The same figure on both sides: the surest stays, the one of the moment kept when they are worth the same.
  for (const [less, more, than] of [[into, from, ">"], [from, into, ">="]] as const)
    await w.db.all(
      `DELETE FROM value v WHERE v.moment = ? AND v.trust <> 'planned' AND EXISTS (SELECT 1 FROM value o WHERE o.moment = ? AND o.measure = v.measure AND o.of IS NOT DISTINCT FROM v.of AND o.trust <> 'planned' AND ${SURE("o")} ${than} ${SURE("v")})`, less, more,
    );
  for (const table of ["value", "photo", "seen"]) await w.db.all(`UPDATE ${table} SET moment = ? WHERE moment = ?`, into, from);
  await w.db.all("INSERT INTO tag (label, moment) SELECT label, ?::int FROM tag WHERE moment = ? ON CONFLICT DO NOTHING", into, from);
  const day = other.done_on ?? other.start_day;
  await set(w, "moment", into, {
    status: "done", text: [kept.text, other.text].filter(Boolean).join("\n"), time: kept.time ?? other.time,
    ...(kept.planned && kept.status !== "done" ? { done_on: doneOn(kept, day) } : {}),
  });
  await erase(w, "moment", from);
  if (slot) await set(w, "moment", into, { slot, planned: true, routine: kept.routine ?? other.routine });
}

/** What the watch gave was something else: it gets a moment of its own, and this one is as if it had not come. */
async function detach(w: Write, row: Row): Promise<void> {
  const seen = await w.db.all<{ uid: string; data: { kind?: string } }>("SELECT uid, data FROM seen WHERE moment = ?", row.id);
  if (!seen.length) throw new UserError(`Nothing in moment ${row.id} came from a watch.`);
  const kind = seen.find((s) => s.data.kind)?.data.kind;
  const day = row.done_on ?? row.end_day ?? row.start_day;
  const type = kind ? (await named(w, "activity", kind)).id : row.type;
  const id = await add(w, "moment", { type, start_day: day, end_day: day, time: row.time, status: "done" });
  await w.db.all("UPDATE value SET moment = ? WHERE moment = ? AND source IS NOT NULL", id, row.id);
  await w.db.all("UPDATE seen SET moment = ?, sorted = true WHERE moment = ?", id, row.id);
  const told = row.text || (await w.db.get("SELECT 1 FROM value WHERE moment = ? AND trust <> 'planned' LIMIT 1", row.id));
  if (row.planned && !told) await set(w, "moment", row.id, { status: "planned", done_on: null });
}

/** A session cannot be missed and have its distance counted. */
async function refuseContradiction(w: Write, id: number, row: Context["row"]): Promise<void> {
  if (row.status !== "missed" && row.status !== "cancelled") return;
  if (await w.db.get("SELECT 1 FROM value WHERE moment = ? AND trust <> 'planned' LIMIT 1", id))
    throw new UserError(`Contradiction: moment ${id} "${await nameOf(w, row)}" is said to be not done or cancelled, but its figures were told. If it took place, its \`status\` is "done". If not, take these figures away with null, or tell what they did instead in another moment.`);
}

/** What an event does to the sessions around it changed: not for a note, a feeling, or a pain that eases. */
async function moved(w: Write, id: number, row: Context["row"], old: Row | undefined): Promise<boolean> {
  if (!row.effect && !old?.effect) return false;
  if (!old || old.start_day !== row.start_day || old.end_day !== row.end_day || old.effect !== row.effect) return true;
  const pain = (await known(w)).coded("measure", "pain");
  const levels = pain ? await w.db.all<{ value: number }>("SELECT value FROM value WHERE moment = ? AND measure = ? ORDER BY day, id", id, pain.id) : [];
  const was = await w.db.get<{ before: number }>("SELECT jsonb_array_length(was->'value') AS before FROM change WHERE save = ? AND kind = 'moment' AND ref = ?", w.id, id);
  return levels.length > 1 && levels.at(-1)!.value > levels.at(-2)!.value && levels.length !== was?.before;
}
