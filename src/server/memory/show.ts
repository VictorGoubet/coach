import type { NamedValue } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import { PHOTO_QUERY, type Store } from "../data/store.ts";
import { normal } from "../data/vocabulary.ts";
import { draw } from "../page/layout.ts";
import { type Compared, compare } from "../training/exercises.ts";
import { extracts } from "./extract.ts";

/** `brief` keeps, of the original words, only what is about the item. */
export async function show(store: Store, kind: string, id: number, brief = false): Promise<Record<string, unknown>> {
  if (kind === "entry") {
    const [entry] = await store.entriesById([id]);
    if (!entry) throw new UserError(`Entry ${id} does not exist.`, 404);
    const [seen, said] = [await store.seenIn(id), await store.linkedMessages("moment", id)];
    return {
      ...entry,
      ...(brief ? {} : { name: entry.title }),
      ...draw(entry, (await store.layouts()).get(normal(entry.type))),
      ...(entry.planned_id === null ? {} : { compared: await comparedWith(store, entry.planned_id, entry.measures) }),
      ...(brief ? withSeen(seen, extracts(said, `${entry.type} ${entry.title}`, [entry.text, ...entry.measures.map((m) => `${m.name} ${m.subject ?? ""}`)].join("\n"))) : { said: [...seen, ...said] }),
      photos: await store.db.all(`${PHOTO_QUERY} WHERE moment = ? ORDER BY id`, id),
    };
  }
  if (kind === "planned") {
    const [planned] = await store.plannedById([id]);
    if (!planned) throw new UserError(`Planned item ${id} does not exist.`, 404);
    const entries = planned.entry_id === null ? [] : (await store.entriesById([id])).map((e) => ({ id: e.id, title: e.title, day: e.day }));
    const said = await store.linkedMessages("moment", id);
    return { ...planned, entries, ...(brief ? extracts(said, `${planned.type} ${planned.title}`, [planned.content, planned.why, ...planned.exercises.map((e) => e.name)].join("\n")) : { said }) };
  }
  if (kind === "document") return { ...(await store.document(id)), versions: await versions(store, id) };
  if (kind === "message") {
    await store.mustExist("message", id, "Message");
    return (await store.db.get("SELECT id, at, session, source, text, state FROM message WHERE id = ?", id))!;
  }
  if (kind === "event") {
    const event = (await store.events()).find((e) => e.id === id);
    if (!event) throw new UserError(`Event ${id} does not exist.`, 404);
    const said = await store.linkedMessages("moment", id);
    return { ...event, ...(brief ? extracts(said, [event.type, event.title, event.pain?.place].join(" "), event.note) : { said }) };
  }
  throw new UserError("Unknown kind. Use entry, planned, document, message or event.");
}

const withSeen = <S, T extends { said: object[] }>(seen: S[], rest: T) => ({ ...rest, said: [...seen, ...rest.said] });

/** Each text it had, from the latest. */
async function versions(store: Store, note: number): Promise<{ at: string; author: string; body: string }[]> {
  const all = await store.db.all<{ at: string; author: string; before: string | null }>("SELECT w.at, w.author, c.was->'row'->>'text' AS before FROM change c JOIN save w ON w.id = c.save WHERE c.kind = 'note' AND c.ref = ? AND NOT w.undone ORDER BY c.id", note);
  const { body } = await store.document(note);
  return all.map(({ at, author }, i) => ({ at, author, body: i + 1 < all.length ? (all[i + 1]!.before ?? "") : body })).filter((v, i, list) => i === 0 || v.body !== list[i - 1]!.body).toReversed();
}

async function comparedWith(store: Store, plannedId: number, measures: NamedValue[]): Promise<Compared[]> {
  const exercises = await store.exercisesFor(plannedId);
  return exercises.length ? (await compare(store, exercises, measures)).compared : [];
}
