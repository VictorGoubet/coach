import type { Row, Rows } from "../data/load.ts";
import { normal, watchKey } from "../data/vocabulary.ts";
import { factor } from "./names.ts";
import type { Old, OldMeasure } from "./read.ts";

const count = <T>(rows: T[], keep: (row: T) => boolean) => rows.filter(keep).length;
const same = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

/** Counts everything again from both sides, without what the conversion knew: what does not add up, in words. */
export function check(old: Old, rows: Rows): string[] {
  const wrong: string[] = [];
  const equal = (what: string, before: number, after: number) => {
    if (!same(before, after)) wrong.push(`${what}: ${before} before, ${after} after`);
  };
  const kinds = new Map(rows.label.map((l) => [l.id as number, l]));
  const entries = new Set(old.entry.map((e) => e.id));
  const live = old.entry.filter((e) => !e.replaced_by || !entries.has(e.replaced_by));
  const told = live.filter((e) => e.auto !== "day");
  const planned = new Set(old.planned.map((p) => p.id));

  const kindOf = (m: Row) => kinds.get(m.type as number)?.kind;
  const own = rows.moment.filter((m) => !m.one_of && kindOf(m) !== "event");
  const beside = own.length - old.planned.length;
  const answered = new Set(told.filter((e) => e.planned_id && planned.has(e.planned_id)).map((e) => e.planned_id)).size;
  if (beside > told.length || beside < told.length - answered) wrong.push(`what happened: ${told.length} before, ${beside} after beside what was planned`);
  const days = new Set(own.map((m) => m.done_on ?? m.end_day));
  equal("what happened on a day that is now empty", 0, count(told, (e) => !days.has(e.day)));
  equal("events", old.event.length, count(rows.moment, (m) => kindOf(m) === "event" && kinds.get(m.type as number)?.code !== "phase"));
  equal("choices", old.planned.reduce((n, p) => n + p.choices.length, 0), count(rows.moment, (m) => Boolean(m.one_of)));

  for (const state of ["pending", "handled", "nothing"]) equal(`messages ${state}`, count(old.message, (m) => m.source !== "watch" && m.state === state), count(rows.message, (m) => m.state === state));
  equal("photos", old.photo.length, rows.photo.length);
  equal("facts, documents and reviews",
    old.trait.length + count(old.document, (d) => d.kind !== "goal" || !d.active) + count(old.morning, (m) => m.text !== "") + count(old.morning, (m) => m.idea !== "") + (old.program.length ? 1 : 0), rows.note.length);

  // Every figure told, by the name of what it measures.
  const given = new Set(live.map((e) => e.id));
  const names = new Map<string, Row>();
  for (const l of rows.label) if (l.kind === "measure") for (const n of [l.name as string, ...(l.aliases as string[])]) names.set(normal(n), names.get(normal(n)) ?? l);
  const placeOf = (m: OldMeasure) => (m.subject !== null && names.get(normal(`${m.name} (${m.subject})`))) || names.get(normal(m.name));
  const measures = new Map(old.measure.map((m) => [m.id, m]));
  const before = new Map<number, { n: number; sum: number; name: string }>();
  for (const v of old.measure_value) {
    if (v.entry_id === null || !given.has(v.entry_id)) continue;
    const m = measures.get(v.measure_id)!;
    const key = watchKey({ ...m, aliases: [] });
    if (key === "all_out" || (key === "muscle_sets" && m.subject !== null)) continue;
    const label = placeOf(m);
    if (!label) {
      wrong.push(`${m.name}: nowhere to be found`);
      continue;
    }
    const all = before.get(label.id as number) ?? { n: 0, sum: 0, name: label.name as string };
    before.set(label.id as number, { ...all, n: all.n + 1, sum: all.sum + v.value * (factor(m.unit, label.unit as string) ?? 1) });
  }
  const mine = new Set(["height", "told", "pain", "portions"]);
  const after = Map.groupBy(rows.value.filter((v) => v.trust !== "planned" && (v.moment !== null || v.day !== null) && !mine.has(kinds.get(v.measure as number)!.code as string) && kinds.get(v.of as number)?.kind !== "muscle"), (v) => v.measure as number);
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const name = before.get(id)?.name ?? (kinds.get(id)!.name as string);
    equal(`${name}, figures`, before.get(id)?.n ?? 0, after.get(id)?.length ?? 0);
    equal(`${name}, in all`, before.get(id)?.sum ?? 0, (after.get(id) ?? []).reduce((n, v) => n + (v.value as number), 0));
  }
  return wrong;
}
