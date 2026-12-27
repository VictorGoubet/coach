import type { Row, Rows } from "./load.ts";
import { indexable } from "./vocabulary.ts";

const wordsOf = (...parts: unknown[]) => indexable(parts.filter(Boolean).join("\n"));

/** Gives each message, moment and note the words the search finds it by: its own, and the names of what it is about. */
export function withWords(rows: Pick<Rows, "label" | "routine" | "message" | "moment" | "step" | "value" | "note" | "tag">): void {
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
