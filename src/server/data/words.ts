import type { Db, Value } from "./db.ts";
import type { Row, Rows } from "./load.ts";
import { indexable } from "./vocabulary.ts";

const wordsOf = (...parts: unknown[]) => indexable(parts.filter(Boolean).join("\n"));

type Searched = Pick<Rows, "label" | "routine" | "message" | "moment" | "step" | "value" | "note" | "tag">;

/** Gives each message, moment and note the words the search finds it by: its own, and the names of what it is about. */
export function withWords(rows: Searched): void {
  const labels = new Map(rows.label.map((l) => [l.id, l.name]));
  const routines = new Map(rows.routine.map((r) => [r.id, r.title]));
  const by = (all: Row[], key: string) => Map.groupBy(all.filter((r) => (r[key] ?? null) !== null), (r) => r[key]);
  const [steps, tags, figures, options] = [by(rows.step, "moment"), by(rows.tag, "moment"), by(rows.value, "moment"), by(rows.moment, "one_of")];
  for (const m of rows.message) m.words = wordsOf(m.text);
  for (const n of rows.note) n.words = wordsOf(n.title, labels.get(n.topic), n.text);
  for (const m of rows.moment) {
    const things = new Set([...(steps.get(m.id) ?? []).map((s) => s.thing), ...(tags.get(m.id) ?? []).map((t) => t.label), ...(figures.get(m.id) ?? []).map((v) => v.of)]);
    m.words = wordsOf(
      m.title ?? routines.get(m.routine), labels.get(m.type), m.text, m.why, m.aim, m.how, m.condition,
      ...(options.get(m.id) ?? []).flatMap((o) => [o.condition, o.title]), ...[...things].map((id) => labels.get(id)),
    );
  }
}

/** Those of what a write just changed. */
export async function reword(db: Db, moments: number[], notes: number[]): Promise<void> {
  const some = (ids: number[]) => `IN (${[0, ...ids].join(", ")})`;
  const all = (sql: string, ...args: Value[]) => db.all<Row>(sql, ...args);
  const rows: Searched = {
    message: [], label: await all("SELECT id, name FROM label"), routine: await all("SELECT id, title FROM routine"),
    moment: await all(`SELECT id, type, routine, title, text, why, aim, how, condition, one_of FROM moment WHERE id ${some(moments)} OR one_of ${some(moments)}`),
    step: await all(`SELECT moment, thing FROM step WHERE moment ${some(moments)} ORDER BY id`), value: await all(`SELECT moment, of FROM value WHERE moment ${some(moments)} ORDER BY id`),
    tag: await all(`SELECT moment, label FROM tag WHERE moment ${some(moments)}`), note: await all(`SELECT id, topic, title, text FROM note WHERE id ${some(notes)}`),
  };
  withWords(rows);
  for (const [table, ids] of [["moment", moments], ["note", notes]] as const) {
    const found = rows[table].filter((r) => ids.includes(r.id as number)).map(({ id, words }) => ({ id, words }));
    if (found.length) await db.all(`UPDATE ${table} t SET words = to_tsvector('simple', r.words) FROM jsonb_to_recordset(?::jsonb) AS r(id INTEGER, words TEXT) WHERE r.id = t.id`, JSON.stringify(found));
  }
}
