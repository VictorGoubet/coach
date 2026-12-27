import type { Kind } from "../data/labels.ts";
import type { MeasureRow } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { allCards } from "../training/cards.ts";
import { program } from "../training/program.ts";
import { ofDay } from "./grammar.ts";
import { written } from "./written.ts";

const OPENING = 300;

/** All there is of one sort, in the words `save` takes. */
export async function list(store: Store, what: string, kind?: string): Promise<unknown> {
  switch (what) {
    case "labels":
      return labels(store, kind);
    case "notes": {
      const words = await written(store);
      return (await store.notes()).filter((n) => !ofDay({ topic: n.code ?? undefined })).map((n) => words.note(n.text.length > OPENING ? { ...n, text: `${n.text.slice(0, OPENING).trimEnd()}… (more: show note ${n.id})` } : n));
    }
    case "routines": {
      const [words, today, agreed] = [await written(store), await store.today(), await program(store)];
      if (!agreed) return null;
      const { sessions: _sessions, updated_at: _at, ...head } = agreed;
      return { ...head, routines: (await store.routines()).filter((r) => r.from_day <= today && (r.to_day === null || r.to_day >= today)).map((r) => words.routine(r)) };
    }
    case "goals":
      return goals(store);
    case "moments": {
      const [words, today] = [await written(store), await store.today()];
      const rows = await store.moments("(s.kind = 'event' OR (m.planned AND s.state NOT IN ('done', 'cancelled'))) AND (m.end_day IS NULL OR m.end_day >= ?) ORDER BY m.start_day, m.time NULLS FIRST, m.id", today);
      const planned = new Map((await store.plannedById(rows.filter((m) => m.one_of === null).map((m) => m.id))).map((p) => [p.id, p]));
      return rows.filter((m) => m.one_of === null).map((m) => words.moment(m, rows.filter((o) => o.one_of === m.id), planned.get(m.id)));
    }
    case "photos":
      return (await store.photos()).map(({ mime: _mime, ...photo }) => photo);
  }
  throw new UserError("Unknown list. Use labels, notes, routines, goals, moments, photos or pending.");
}

/** The names of each kind, or all that is true of those of one. */
async function labels(store: Store, kind: string | undefined): Promise<unknown> {
  const { all } = await store.labels();
  if (kind === undefined) return Object.fromEntries([...Map.groupBy(all, (l) => l.kind)].map(([k, found]) => [k, found.map((l) => l.name)]));
  if (kind === "measure") return byName(await store.followed());
  if (kind === "exercise") return allCards(store, (await store.agreedSessions()).flatMap((s) => s.exercises ?? []));
  const found = all.filter((l) => l.kind === (kind as Kind));
  if (!found.length) throw new UserError(`Nothing of the kind "${kind}". There are: ${[...new Set(all.map((l) => l.kind))].sort().join(", ")}.`);
  const [words, worth] = [await written(store), await store.worth()];
  return found.map((l) => words.label(l, worth.get(l.id)));
}

/** A hundred exercises are one measure of a hundred things. */
const byName = (measures: MeasureRow[]) =>
  [...Map.groupBy(measures, (m) => JSON.stringify([m.name, m.unit]))].map(([, found]) => {
    const { name, unit, daily, description, area, aliases } = found[0]!;
    const of = found.flatMap((m) => m.subject ?? []);
    return { name, unit, daily, ...(description ? { description } : {}), ...(area ? { area } : {}), ...(of.length ? { of } : aliases.length ? { also: aliases } : {}) };
  });

/** What they want, and where each figure should get. */
async function goals(store: Store): Promise<object> {
  const measures = new Map((await store.measures()).map((m) => [m.id, m]));
  const targets = await store.targets();
  const name = (m: MeasureRow) => ({ measure: m.name, ...(m.subject === null ? {} : { of: m.subject }) });
  const line = (id: string) => { const t = targets.find((x) => x.measure.id === id && x.per === null); return t ? { value: t.value, ...(t.max === null ? {} : { max: t.max }), ...(t.by ? { by: t.by } : {}) } : {}; };
  const { goals: wanted } = await store.person();
  const loads = (await store.labels()).coded("measure", "exercise_load");
  const told = new Set(wanted.flatMap((g) => g.measures.map((m) => m.id)));
  return {
    goals: wanted.map(({ title, text, measures: by, strength }) => ({
      title, ...(text ? { text } : {}),
      told_by: [...by.flatMap(({ id, better }) => { const m = measures.get(id); return m ? [{ ...name(m), ...line(id), ...(better ? { better } : {}) }] : []; }), ...(strength ? [{ measure: loads!.name }] : [])],
    })),
    targets: targets.filter((t) => t.per !== null || !told.has(t.measure.id)).map((t) => ({ ...name(t.measure), value: t.value, ...(t.max === null ? {} : { max: t.max }), ...(t.per ? { per: t.per } : {}), ...(t.by ? { by: t.by } : {}) })),
  };
}
