import { UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { compare } from "../training/exercises.ts";
import { extracts } from "./extract.ts";
import { written } from "./written.ts";

/** One thing in full, in the words `save` takes, with what was said of it or the texts it had. */
export async function show(store: Store, kind: string, id: number): Promise<Record<string, unknown>> {
  switch (kind) {
    case "moment":
      return moment(store, id);
    case "note": {
      const note = (await store.notes()).find((n) => n.id === id);
      if (!note) throw new UserError(`Note ${id} does not exist.`, 404);
      return { ...(await written(store)).note(note), versions: await versions(store, id, note.text) };
    }
    case "label": {
      const label = (await store.labels()).all.find((l) => l.id === id);
      if (!label) throw new UserError(`Label ${id} does not exist.`, 404);
      return (await written(store)).label(label, (await store.worth()).get(id));
    }
    case "message": {
      const message = await store.db.get<Record<string, unknown>>("SELECT id, at, session, source, text, state FROM message WHERE id = ?", id);
      if (!message) throw new UserError(`Message ${id} does not exist.`, 404);
      return message;
    }
  }
  throw new UserError("Unknown kind. Use moment, note, label or message.");
}

async function moment(store: Store, id: number): Promise<Record<string, unknown>> {
  const rows = await store.moments("m.id = ? OR m.one_of = ? ORDER BY m.id", id, id);
  const row = rows.find((m) => m.id === id);
  if (!row) throw new UserError(`Moment ${id} does not exist.`, 404);
  const [planned, [entry]] = [(await store.plannedById([id])).find((p) => p.id === id), await store.entriesById([id])];
  const shown = (await written(store)).moment(row, rows.filter((m) => m.id !== id), planned);
  const expected = entry?.planned ? await store.exercisesFor(id) : [];
  const words = [row.text, row.why, planned?.content, ...(planned?.exercises ?? []).map((e) => e.name), ...(entry?.measures ?? []).map((m) => `${m.name} ${m.subject ?? ""}`)].filter(Boolean).join("\n");
  const { said, ...rest } = extracts(await store.linkedMessages("moment", id), `${entry?.type ?? planned?.type ?? ""} ${row.name}`, words);
  const photos = (await store.photos()).filter((p) => p.moment === id).map((p) => p.id);
  return {
    ...shown, ...(expected.length ? { compared: (await compare(store, expected, entry!.measures)).compared } : {}), said: [...(await store.seenIn(id)), ...said], ...rest, ...(photos.length ? { photos } : {}),
  };
}

/** Each text it had, from the latest. */
async function versions(store: Store, note: number, text: string): Promise<{ at: string; author: string; text: string }[]> {
  const all = await store.db.all<{ at: string; author: string; before: string | null }>("SELECT w.at, w.author, c.was->'row'->>'text' AS before FROM change c JOIN save w ON w.id = c.save WHERE c.kind = 'note' AND c.ref = ? AND NOT w.undone ORDER BY c.id", note);
  return all.map(({ at, author }, i) => ({ at, author, text: i + 1 < all.length ? (all[i + 1]!.before ?? "") : text })).filter((v, i, list) => i === 0 || v.text !== list[i - 1]!.text).toReversed();
}
