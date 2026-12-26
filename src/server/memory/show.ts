import type { Entry, NamedValue } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import { ENTRY_QUERY, PHOTO_QUERY, type Store } from "../data/store.ts";
import { normal } from "../data/vocabulary.ts";
import { draw } from "../page/layout.ts";
import { type Compared, compare } from "../training/exercises.ts";
import { extracts } from "./extract.ts";

/** `brief` keeps, of the original words, only what is about the item. */
export async function show(store: Store, kind: string, id: number, brief = false): Promise<Record<string, unknown>> {
  if (kind === "entry") {
    await store.mustExist("entry", id, "Entry");
    const entry = (await store.db.get<Entry>(`${ENTRY_QUERY} WHERE e.id = ?`, id))!;
    return {
      ...entry,
      ...(brief ? {} : { name: (await store.namesOf([entry]))[0]! }),
      ...draw(entry, (await store.layouts()).get(normal(entry.type))),
      ...(entry.planned_id === null ? {} : { compared: await comparedWith(store, entry.planned_id, entry.measures) }),
      ...(brief ? extracts(await store.linkedMessages("entry", id), `${entry.type} ${entry.title}`, [entry.text, ...entry.measures.map((m) => `${m.name} ${m.subject ?? ""}`)].join("\n")) : { said: await store.linkedMessages("entry", id) }),
      photos: await store.db.all(`${PHOTO_QUERY} WHERE entry_id = ? ORDER BY id`, id),
    };
  }
  if (kind === "planned") {
    await store.mustExist("planned", id, "Planned item");
    const [planned] = await store.plannedById([id]);
    const entries = await store.db.all("SELECT id, title, day FROM entry WHERE planned_id = ? AND replaced_by IS NULL ORDER BY id", id);
    const said = await store.linkedMessages("planned", id);
    return { ...planned, entries, ...(brief ? extracts(said, `${planned!.type} ${planned!.title}`, [planned!.content, planned!.why, ...planned!.exercises.map((e) => e.name)].join("\n")) : { said }) };
  }
  if (kind === "document") {
    const versions = await store.db.all("SELECT at, author, body FROM document_version WHERE document_id = ? ORDER BY id DESC", id);
    return { ...(await store.document(id)), versions };
  }
  if (kind === "message") {
    await store.mustExist("message", id, "Message");
    return (await store.db.get("SELECT id, at, session, source, text, state FROM message WHERE id = ?", id))!;
  }
  if (kind === "event") {
    await store.mustExist("event", id, "Event");
    const event = (await store.events()).find((e) => e.id === id)!;
    const said = await store.linkedMessages("event", id);
    return { ...event, ...(brief ? extracts(said, [event.type, event.title, event.pain?.place].join(" "), event.note) : { said }) };
  }
  throw new UserError("Unknown kind. Use entry, planned, document, message or event.");
}

async function comparedWith(store: Store, plannedId: number, measures: NamedValue[]): Promise<Compared[]> {
  const exercises = await store.exercisesFor(plannedId);
  return exercises.length ? (await compare(store, exercises, measures)).compared : [];
}
