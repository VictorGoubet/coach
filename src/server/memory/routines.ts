import { isDeepStrictEqual } from "node:util";
import { LAID, type RoutineRow } from "../data/moments.ts";
import { type Exercise, UserError } from "../data/schemas.ts";
import { normal } from "../data/vocabulary.ts";
import { addDays, dayNumber, weekNumber, weekStart } from "../time.ts";
import { adjusted } from "../training/program.ts";
import { putFigures } from "./figures.ts";
import type { Amount, RoutineInput } from "./grammar.ts";
import { type Write, add, log, purge, set } from "./history.ts";
import { known, named } from "./names.ts";
import { writeSteps } from "./moments.ts";

const live = (r: RoutineRow, day: string) => r.from_day <= day && (r.to_day === null || r.to_day >= day);

/** The session that goes by this title, as it was that day, or as it is today. */
export async function sessionOn(w: Write, title: string, day: string): Promise<RoutineRow | undefined> {
  const all = (await w.store.routines()).filter((r) => normal(r.title) === normal(title));
  return all.find((r) => live(r, day)) ?? all.find((r) => live(r, w.today));
}
export async function agreedRoutine(w: Write, title: string, day: string): Promise<RoutineRow> {
  const found = await sessionOn(w, title, day);
  if (found) return found;
  const all = (await w.store.routines()).filter((r) => live(r, w.today)).map((r) => r.title);
  throw new UserError(`The program has no session "${title}". It has: ${all.join(", ") || "none"}.`);
}

type Content = Pick<RoutineRow, "type" | "title" | "aim" | "how" | "days" | "other_days" | "times" | "every" | "turn" | "rhythm" | "part" | "optional">;
const COLUMNS = ["type", "title", "aim", "how", "days", "other_days", "times", "every", "turn", "rhythm", "part", "optional"] as const;

/** Changes the program, one session at a time. Gives the moments to come that move with it. */
export async function saveRoutine(w: Write, input: RoutineInput, why = input.why): Promise<number[]> {
  const old = (await w.store.routines()).find((r) => live(r, w.today) && normal(r.title) === normal(input.title));
  const say = () => {
    if (!why) throw new UserError('Say why the program changes, in one sentence for the person: "why".');
    return why;
  };
  if (input.ended) {
    if (!old) await agreedRoutine(w, input.title, w.today);
    await set(w, "routine", old!.id, { to_day: addDays(w.today, -1), why: say() });
    return [];
  }
  const next = await contentOf(w, input, old);
  const before = old ? ((await w.store.sessionOf(old)).exercises ?? []) : [];
  const steps = input.steps === undefined ? before : input.steps === null ? [] : Array.isArray(input.steps) ? await inTheirWords(w, input.steps) : adjusted(before, input.steps);
  const figures = await changedFigures(w, old, input.figures);
  const same = old && COLUMNS.every((k) => isDeepStrictEqual(old[k], next[k])) && isDeepStrictEqual(steps, before) && !Object.keys(figures).length;
  if (same) {
    if (input.purge_history) await purgeWords(w, old);
    return [];
  }
  if (!old) {
    const rank = 1 + Math.max(-1, ...(await w.store.routines()).map((r) => r.rank));
    const id = await add(w, "routine", { ...next, rank, why: why ?? "", from_day: w.today });
    await writeSteps(w, "routine", id, steps);
    await putFigures(w, { routine: id }, figures, "planned");
    return [];
  }
  const id = await newVersion(w, old, { ...next, why: say() }, Boolean(input.later_only));
  if (!isDeepStrictEqual(steps, before)) await writeSteps(w, "routine", id, steps);
  await putFigures(w, { routine: id }, figures, "planned");
  if (input.later_only) await keepLaid(w, old.id);
  const changed = input.later_only ? [] : await follow(w, old, id, next, input);
  if (input.purge_history) await purgeWords(w, (await w.store.routines()).find((r) => r.id === id)!);
  return changed;
}

/** What it is once changed: what is not given stays. */
async function contentOf(w: Write, input: RoutineInput, old: RoutineRow | undefined): Promise<Content> {
  const { rename, title, activity, when, group, or_days, days, times, first } = input;
  if (!old && !activity) throw new UserError(`"${title}" is not in the program yet: say its \`activity\`. ${(await w.store.agreedSessions()).length ? `It has: ${(await w.store.agreedSessions()).map((s) => s.title).join(", ")}.` : ""}`.trim());
  const taken = rename === undefined ? undefined : (await w.store.routines()).find((r) => r !== old && live(r, w.today) && normal(r.title) === normal(rename));
  if (taken) throw new UserError(`Another session is already called "${taken.title}".`);
  const kept = <T>(given: T | null | undefined, before: T, none: T): T => (given === undefined ? before : (given ?? none));
  const part = kept(group, old?.part ?? "", "");
  // Weeks A and B, or blocks, are placed by hand.
  const every = input.every === undefined ? (old && old.part === part ? old.every : part ? null : 1) : input.every;
  const weeks = first === undefined ? undefined : weekNumber(first);
  return {
    type: activity ? (await named(w, "activity", activity)).id : old!.type, title: rename ?? old?.title ?? title, aim: kept(input.aim, old?.aim ?? "", ""), how: kept(input.how, old?.how ?? "", ""),
    days: kept(days, old?.days ?? [], []), other_days: kept(or_days, old?.other_days ?? [], []), times: times === undefined ? (old?.times ?? null) : times, every, turn: weeks === undefined || !every ? (old?.turn ?? 0) : weeks % every,
    rhythm: kept(when, old?.rhythm ?? "", ""), part, optional: input.optional ?? old?.optional ?? false,
  };
}

/** The same exercise keeps the name it goes by. */
async function inTheirWords(w: Write, list: Exercise[]): Promise<Exercise[]> {
  const labels = await known(w);
  const word = (name: string) => { const l = labels.find("exercise", name); return l?.card.on ?? l?.name ?? name; };
  return list.map((e) => ({ ...e, name: word(e.name), ...(e.or ? { or: e.or.map((o) => (typeof o === "string" ? word(o) : { ...o, name: word(o.name) })) } : {}) }));
}

/** The figures given that say something else than those it has. */
async function changedFigures(w: Write, old: RoutineRow | undefined, given: RoutineInput["figures"]): Promise<Record<string, Amount | null>> {
  if (given === undefined) return {};
  const labels = await known(w);
  const has = (old?.figures ?? []).filter((v) => v.of === null).map((v) => ({ name: labels.get(v.measure).name, amount: v.low === null || v.high === null ? v.value : ([v.low, v.high] as [number, number]) }));
  if (given === null) return Object.fromEntries(has.map((v) => [v.name, null]));
  const found = (name: string) => { const l = labels.find("measure", name); return has.find((v) => v.name === l?.name)?.amount ?? null; };
  return Object.fromEntries(Object.entries(given).filter(([name, amount]) => !isDeepStrictEqual(found(name), amount)));
}

/** What is over keeps the session as it was: it closes, and a new one follows. Changed again the day it was decided, it is the same one. */
async function newVersion(w: Write, old: RoutineRow, next: Content & { why: string }, apart: boolean): Promise<number> {
  if (old.from_day === w.today && !apart) {
    await set(w, "routine", old.id, next);
    return old.id;
  }
  const id = await add(w, "routine", { ...next, was: old.id, rank: old.rank, from_day: w.today });
  await w.db.all("INSERT INTO step (routine, rank, choice, thing, dose) SELECT ?::int, rank, choice, thing, dose FROM step WHERE routine = ? ORDER BY id", id, old.id);
  await w.db.all("INSERT INTO value (measure, of, routine, part, value, low, high, trust) SELECT measure, of, ?::int, part, value, low, high, trust FROM value WHERE routine = ? ORDER BY id", id, old.id);
  await set(w, "routine", old.id, { to_day: addDays(w.today, -1) });
  return id;
}

/** Those the program already laid stay as they are, as if someone had asked for it: only later ones follow. */
async function keepLaid(w: Write, routine: number): Promise<void> {
  for (const { id } of await w.db.all<{ id: number }>(`SELECT id FROM moment m WHERE routine = ? AND ${LAID} AND end_day >= ? ORDER BY id`, routine, w.today)) await log(w, "moment", id);
}

/** Those to come that someone changed are of the session as it is now. The others are laid again. The ones with exercises of their own take the same change, when it speaks of one of theirs. */
async function follow(w: Write, old: RoutineRow, id: number, next: Content, input: RoutineInput): Promise<number[]> {
  const coming = await w.db.all<{ id: number; title: string | null; start_day: string; end_day: string; own: boolean }>(
    `SELECT id, title, start_day, coalesce(end_day, start_day) AS end_day, (how IS NOT NULL OR EXISTS (SELECT 1 FROM step WHERE moment = m.id)) AS own
     FROM moment m WHERE routine = ? AND status = 'planned' AND NOT ${LAID} AND one_of IS NULL AND coalesce(end_day, start_day) >= ? ORDER BY start_day, id`, old.id, w.today,
  );
  const shaped = COLUMNS.some((k) => !isDeepStrictEqual(old[k], next[k]));
  const [gone, added] = [old.days.filter((d) => !next.days.includes(d)), next.days.filter((d) => !old.days.includes(d))];
  const changed: number[] = [];
  for (const m of coming) {
    const follows = m.title === null || normal(m.title) === normal(old.title);
    const day = follows && m.start_day === m.end_day ? added[gone.indexOf(dayNumber(m.start_day))] : undefined;
    const start = day === undefined ? m.start_day : addDays(weekStart(m.start_day), day - 1);
    await set(w, "moment", m.id, { routine: id, ...(start >= w.today && start !== m.start_day ? { start_day: start, end_day: start } : {}), ...(follows && m.title !== null ? { title: next.title } : {}) });
    if (follows && (shaped || !m.own)) changed.push(m.id);
    if (!m.own || !follows || !input.steps || Array.isArray(input.steps)) continue;
    const [item] = await w.store.plannedById([m.id]);
    let steps = item!.exercises;
    for (const [name, change] of Object.entries(input.steps)) {
      try {
        steps = adjusted(steps, { [name]: change });
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
      }
    }
    if (isDeepStrictEqual(steps, item!.exercises)) continue;
    await log(w, "moment", m.id);
    await writeSteps(w, "moment", m.id, steps);
    changed.push(m.id);
  }
  return [...new Set(changed)];
}

/** The versions of before keep their figures, which count, and lose their words. */
async function purgeWords(w: Write, now: RoutineRow): Promise<void> {
  const all = await w.store.routines();
  const past: RoutineRow[] = [];
  for (let r = all.find((x) => x.id === now.was); r; r = all.find((x) => x.id === r!.was)) past.push(r);
  for (const r of past) {
    await set(w, "routine", r.id, { aim: "", how: "", why: "", rhythm: "" });
    await w.db.all("UPDATE step SET dose = dose - '{note,effort,more}'::text[] WHERE routine = ?", r.id);
  }
  await purge(w, "routine", [now.id, ...past.map((r) => r.id)]);
}
