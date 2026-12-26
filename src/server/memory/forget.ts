import { isDeepStrictEqual } from "node:util";
import { type ForgetInput, forgetSchema, parse } from "../data/schemas.ts";
import type { LinkKind, Store } from "../data/store.ts";
import { normal, unwanted } from "../data/vocabulary.ts";
import { only } from "../page/layout.ts";
import { forgetInDishes } from "./dishes.ts";

interface Forgotten {
  documents_to_rewrite: { id: number; kind: string; title: string }[];
  from_the_same_words: { kind: string; id: number; title: string }[];
  /** Their entry is gone: silence would count them as done again. */
  planned_to_settle: number[];
  reminder: string;
}

/** A layout must not go on naming a measure, or a type of activity, that was erased. */
async function forgetInLayouts(store: Store, types: Set<string>): Promise<void> {
  const drop = (type: string) => store.db.all("DELETE FROM layout WHERE person_id = ? AND type = ?", store.personId, type);
  if (types.size) {
    const left = new Set((await store.db.all<{ type: string }>("SELECT DISTINCT type FROM entry WHERE person_id = ?", store.personId)).map((r) => normal(r.type)));
    for (const type of types) if (!left.has(type)) await drop(type);
  }
  const names = new Set((await store.measures()).map((m) => m.name));
  for (const [type, spec] of await store.layouts()) {
    const kept = spec && only(spec, names);
    if (isDeepStrictEqual(kept, spec)) continue;
    if (!kept) await drop(type);
    else await store.db.all("UPDATE layout SET spec = ? WHERE person_id = ? AND type = ?", JSON.stringify(kept), store.personId, type);
  }
}

/** Really erases, words of origin included, and says what may still repeat the fact. */
export async function forget(store: Store, input: ForgetInput): Promise<Forgotten> {
  const f = parse(forgetSchema, input);
  const { db } = store;
  return store.write(async () => {
    // The reviews of the morning may say it too, in words that are not worth keeping.
    await db.all("UPDATE morning SET text = '', idea = '', before = '[]', after = '[]' WHERE person_id = ?", store.personId);
    const flagged = new Set<number>();
    const related: Forgotten["from_the_same_words"] = [];
    const unsettled = new Set<number>();
    const messages = new Set(f.messages);
    const days: string[] = [];
    const types = new Set<string>();
    const hadPhotos = (await store.photos()).length > 0;
    const drop = async (kind: LinkKind, id: number, what: string) => {
      await store.mustExist(kind, id, what);
      for (const m of await store.linkedMessages(kind, id)) messages.add(m.id);
      await db.all("DELETE FROM message_link WHERE kind = ? AND ref = ?", kind, id);
      await store.unindex(kind, id);
      // The watch still has that day, and would bring it back.
      if (kind === "entry") await db.all("INSERT INTO source_seen SELECT uid FROM entry WHERE id = ? AND uid IS NOT NULL ON CONFLICT DO NOTHING", id);
      // Where a target started was worked out from what is being erased.
      if (kind === "entry" || kind === "planned")
        await db.all(
          `UPDATE target SET start_value = NULL WHERE EXISTS (SELECT 1 FROM measure_value v JOIN ${kind} o ON o.id = v.${kind}_id
           WHERE o.id = ? AND v.measure_id = target.measure_id AND o.${kind === "entry" ? "day" : "start_day"} <= target.start_day)`, id,
        );
      await db.all(`DELETE FROM ${kind} WHERE id = ?`, id);
    };
    for (const id of f.documents) await drop("document", id, "Document");
    for (const id of f.photos) {
      await store.mustExist("photo", id, "Photo");
      await db.all("DELETE FROM photo WHERE id = ?", id);
    }
    for (const id of f.entries) {
      await store.mustExist("entry", id, "Entry");
      const chain = await db.all<{ id: number; type: string; day: string; planned_id: number | null }>(
        `WITH RECURSIVE chain(id) AS (SELECT ?::int UNION SELECT e.id FROM entry e JOIN chain c ON e.replaced_by = c.id)
         SELECT id, type, day, planned_id FROM entry WHERE id IN (SELECT id FROM chain)`,
        id,
      );
      const settled = chain.find((e) => e.id === id)!.planned_id;
      if (settled && !f.planned.includes(settled)) unsettled.add(settled);
      for (const link of chain) {
        days.push(link.day);
        types.add(normal(link.type));
        await db.all("DELETE FROM photo WHERE entry_id = ?", link.id);
        await drop("entry", link.id, "Entry");
      }
    }
    for (const id of f.planned) {
      const row = await db.get<{ end_day: string }>("SELECT end_day FROM planned WHERE id = ?", id);
      if (row) days.push(row.end_day);
      await drop("planned", id, "Planned item");
    }
    for (const id of f.events) {
      const event = (await store.events()).find((e) => e.id === id);
      if (event) days.push(event.start, ...(event.end ? [event.end] : []));
      await drop("event", id, "Event");
    }
    for (const id of messages) {
      await store.mustExist("message", id, "Message");
      for (const d of await db.all<{ ref: number }>("SELECT ref FROM message_link WHERE message_id = ? AND kind = 'document'", id))
        flagged.add(d.ref);
      for (const kind of ["entry", "planned", "event"] as const)
        related.push(
          ...(await db.all<{ id: number; title: string }>(
            `SELECT t.id, t.title FROM message_link l JOIN ${kind} t ON t.id = l.ref WHERE l.message_id = ? AND l.kind = ? ORDER BY t.id`, id, kind,
          )).map((item) => ({ kind, ...item })),
        );
      await store.unindex("message", id);
      await db.all("DELETE FROM message WHERE id = ?", id);
    }
    for (const id of f.measures) {
      await store.mustExist("measure", id, "Measure");
      await forgetInDishes(store, id);
      const { name, subject, aliases } = (await store.measures()).find((m) => m.id === id)!;
      for (const m of [{ name, subject }, ...aliases.map((a) => (subject === null ? { name: a, subject } : { name, subject: a }))])
        await db.all("INSERT INTO source_seen VALUES (?) ON CONFLICT DO NOTHING", unwanted(m));
      await db.all("DELETE FROM measure WHERE id = ?", id);
      store.changed();
    }
    await forgetInLayouts(store, types);
    // The build was read in the photos.
    if (f.photos.length || f.entries.length) await db.all("UPDATE person SET shape = NULL WHERE id = ? AND ? AND NOT EXISTS (SELECT 1 FROM photo WHERE person_id = person.id)", store.personId, hadPhotos);
    const documents = await store.documents();
    for (const d of documents) if (d.from && days.some((day) => day >= d.from! && day <= (d.to ?? day))) flagged.add(d.id);
    for (const id of flagged) await db.all("UPDATE document SET to_rewrite = true WHERE id = ?", id);
    return {
      from_the_same_words: related,
      planned_to_settle: [...unsettled],
      documents_to_rewrite: documents.filter((d) => flagged.has(d.id)).map(({ id, kind, title }) => ({ id, kind, title })),
      reminder: "Look for the erased words with search too: another text may repeat them. Search does not cover the program and the traits: list both, and correct them (purge_history for the program).",
    };
  });
}
