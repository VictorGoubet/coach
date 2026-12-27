import { LAID, type RoutineRow, rootsOf } from "../data/moments.ts";
import type { Store } from "../data/store.ts";
import { normal } from "../data/vocabulary.ts";
import { reword } from "../data/words.ts";
import { addDays, diffDays, weekNumber, weekStart } from "../time.ts";

interface Place {
  start: string;
  end: string;
}
/** What a moment takes from its session and its place. */
type Row = Pick<RoutineRow, "type" | "optional"> & { routine: number; start_day: string; end_day: string };
/** A moment of the program, wherever it went since. */
interface Held extends Place, Omit<Row, "routine" | "start_day" | "end_day"> {
  id: number;
  slot: string | null;
  routine: number | null;
  /** Nobody touched it, and it is still to come. */
  free: boolean;
}
/** Something they did that no session of the program holds. */
interface Told {
  title: string;
  type: number;
  day: string;
}
interface Work {
  made: (Row & { slot: string })[];
  moved: (Row & { id: number })[];
  gone: number[];
}
/** The moments it made, moved and took away. */
export type Laid = Record<keyof Work, number[]>;

/** This week and the next: further, the program is the plan. */
const WEEKS = 2;

/** Once a day is enough: the rest of the time, only a write changes what the program says. */
export async function layToday(store: Store): Promise<void> {
  const today = await store.today();
  if (await store.db.get("SELECT 1 FROM person WHERE laid_on = ?", today)) return;
  await lay(store);
  await store.db.all("UPDATE person SET laid_on = ?", today);
}

/** Puts the program in the calendar. What someone moved, changed or cancelled keeps its place as it is. */
export async function lay(store: Store): Promise<Laid> {
  if (!busy(await workOf(store))) return { made: [], moved: [], gone: [] };
  return store.write(async () => {
    const { made, moved, gone } = await workOf(store);
    if (gone.length) await store.db.all(`DELETE FROM moment WHERE id IN (${gone.join(", ")})`);
    if (moved.length)
      await store.db.all(
        `UPDATE moment m SET routine = r.routine, type = r.type, optional = r.optional, start_day = r.start_day, end_day = r.end_day
         FROM jsonb_populate_recordset(NULL::moment, ?::jsonb) r WHERE m.id = r.id`, JSON.stringify(moved),
      );
    const added = made.length
      ? await store.db.all<{ id: number }>(
        `INSERT INTO moment (routine, type, optional, slot, start_day, end_day, status, planned) SELECT routine, type, optional, slot, start_day, end_day, 'planned', true FROM jsonb_populate_recordset(NULL::moment, ?::jsonb) RETURNING id`,
        JSON.stringify(made),
      ) : [];
    const laid = { made: added.map((m) => m.id), moved: moved.map((m) => m.id), gone };
    await reword(store.db, [...laid.made, ...laid.moved], []);
    return laid;
  });
}
const busy = ({ made, moved, gone }: Work) => made.length + moved.length + gone.length > 0;

/** What is missing, what has to move, and what the program no longer holds. */
async function workOf(store: Store): Promise<Work> {
  const work: Work = { made: [], moved: [], gone: [] };
  const [today, routines] = [await store.today(), await store.routines()];
  const mondays = Array.from({ length: WEEKS }, (_, i) => addDays(weekStart(today), 7 * i));
  const families = await heldIn(store, mondays, routines);
  const told = await store.db.all<Told>(
    "SELECT coalesce(m.title, l.name) AS title, m.type, coalesce(m.done_on, m.start_day) AS day FROM moment m JOIN label l ON l.id = m.type WHERE m.status = 'done' AND (NOT m.planned OR m.routine IS NULL) AND l.kind = 'activity' AND m.start_day >= ? ORDER BY m.id", mondays[0]!,
  );
  const program = (await store.notesOn("program")).findLast((n) => !n.ended);
  const root = rootsOf(routines);
  for (const r of routines.filter((x) => x.from_day <= today && (x.to_day === null || x.to_day >= today))) {
    const decided = routines.find((x) => x.id === root(r.id))!.from_day;
    const from = program?.from_day && program.from_day > decided ? program.from_day : decided;
    for (const monday of mondays) {
      const key = `${root(r.id)}/${monday}`;
      const held = families.get(key) ?? [];
      families.delete(key);
      settle(work, { r, key, held, places: placesOf(r, monday, from, program?.to_day ?? null), told, today });
    }
  }
  work.gone.push(...[...families.values()].flat().filter((m) => m.free).map((m) => m.id));
  return work;
}

/** The moments of each session, in each of these weeks. One moved elsewhere still counts for the week it was laid in. */
async function heldIn(store: Store, mondays: string[], routines: RoutineRow[]): Promise<Map<string, Held[]>> {
  const root = rootsOf(routines);
  const held = await store.db.all<Held>(
    `SELECT m.id, m.slot, m.routine, m.type, m.optional, m.start_day AS start, m.end_day AS "end", m.end_day >= ? AND ${LAID} AS free FROM moment m
     WHERE m.one_of IS NULL AND m.planned AND CASE WHEN m.slot IS NULL THEN m.routine IS NOT NULL AND m.start_day BETWEEN ? AND ? ELSE split_part(m.slot, '/', 2) IN (${mondays.map(() => "?").join(", ")}) END
     ORDER BY free, m.start_day, m.id`, await store.today(), mondays[0]!, addDays(mondays.at(-1)!, 6), ...mondays,
  );
  return Map.groupBy(held, (m) => (m.slot === null ? `${root(m.routine!)}/${weekStart(m.start)}` : m.slot.slice(0, m.slot.lastIndexOf("/"))));
}

/** Where the program puts a session in a week: on its days, or free within it, as many times as agreed. A week it only covers in part holds its share. */
function placesOf({ days, times, every, turn }: RoutineRow, monday: string, from: string, to: string | null): Place[] {
  const sunday = addDays(monday, 6);
  const [first, last] = [from > monday ? from : monday, to !== null && to < sunday ? to : sunday];
  if (every === null || weekNumber(monday) % every !== turn || first > last) return [];
  const count = times ?? Math.max(1, days.length);
  // Fewer times than days to choose from: which ones, nobody knows yet.
  const dated = count < days.length ? [] : days.map((n) => addDays(monday, n - 1));
  const free = Math.round(((count - dated.length) * (diffDays(first, last) + 1)) / 7);
  return [...dated.filter((day) => day >= first && day <= last).map((day) => ({ start: day, end: day })), ...Array.from({ length: free }, () => ({ start: monday, end: sunday }))];
}

/** Gives each place of a week to the closest moment that can hold it, then makes, moves or takes away the others. */
function settle(work: Work, { r, key, held, places, told, today }: { r: RoutineRow; key: string; held: Held[]; places: Place[]; told: Told[]; today: string }): void {
  const taken = new Map<Held, Place>();
  const left = new Set(places);
  const pairs = held.flatMap((m) => places.filter((p) => !m.free || p.end >= today).map((p) => ({ m, p, far: apart(m, p) })));
  for (const { m, p } of pairs.toSorted((a, b) => a.far - b.far)) if (!taken.has(m) && left.delete(p)) taken.set(m, p);

  // Told before the program held it: it is that session, and is not expected again.
  for (const p of left) {
    const it = told.findIndex((t) => t.day >= p.start && t.day <= p.end && (normal(t.title) === normal(r.title) || (p.start === p.end && t.type === r.type)));
    if (it >= 0 && left.delete(p)) told.splice(it, 1);
  }

  const row = (p: Place): Row => ({ routine: r.id, type: r.type, optional: r.optional, start_day: p.start, end_day: p.end });
  for (const m of held.filter((x) => x.free)) {
    const place = taken.get(m);
    if (!place) work.gone.push(m.id);
    else if (m.routine !== r.id || m.type !== r.type || m.optional !== r.optional || m.start !== place.start || m.end !== place.end) work.moved.push({ id: m.id, ...row(place) });
  }
  const used = new Set(held.map((m) => m.slot));
  const slots = Array.from({ length: used.size + left.size }, (_, i) => `${key}/${i}`).filter((slot) => !used.has(slot));
  for (const place of left) if (place.end >= today) work.made.push({ slot: slots.shift()!, ...row(place) });
}

/** In days. A place already held as it is comes first, so that nothing moves without a reason. */
function apart(m: Held, p: Place): number {
  if (m.start === p.start && m.end === p.end) return m.free ? -2 : -1;
  return p.start < p.end && m.start >= p.start && m.start <= p.end ? 0 : Math.abs(diffDays(p.start, m.start));
}

/** The sessions that stand in groups, weeks A and B or blocks: nothing says which weeks, so they are placed by hand, or not at all. */
export async function byHand(store: Store): Promise<string | undefined> {
  const today = await store.today();
  const root = rootsOf(await store.routines());
  const ahead = new Set((await store.db.all<{ routine: number }>("SELECT DISTINCT routine FROM moment WHERE planned AND routine IS NOT NULL AND status = 'planned' AND end_day >= ?", today)).map((m) => root(m.routine)));
  const left = (await store.routines()).filter((r) => r.every === null && !r.optional && r.from_day <= today && (r.to_day === null || r.to_day >= today) && !ahead.has(root(r.id)));
  if (!left.length) return undefined;
  return `Nothing says which weeks these sessions of the program take place, so none is in the calendar: ${left.map((r) => `"${r.title}" (${r.part || "no group"})`).join(", ")}. Every week: \`every: 1\`. One week out of two: \`every: 2\` and \`first\`, a day of the first one. Otherwise plan them yourself, for this week and the next.`;
}
