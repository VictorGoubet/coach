import type { Entry } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { normal } from "../data/vocabulary.ts";
import { type Compared, compare } from "../training/exercises.ts";
import { type SessionPage, sessionPage } from "../training/session.ts";
import { type Drawn, draw } from "./layout.ts";

/** What was told or measured of a moment, next to what was planned. */
export interface Told extends Entry, Drawn {
  compared: Compared[];
  words: { id: number; text: string }[];
  photos: { id: number; caption: string }[];
}
/** A session to follow, until something is told of it. */
export interface Opened {
  told: Told | null;
  session: SessionPage | null;
}

export async function momentPage(store: Store, id: number): Promise<Opened> {
  const [entry] = await store.entriesById([id]);
  if (entry) return { told: await told(store, entry), session: null };
  const [planned] = await store.plannedById([id]);
  if (!planned) throw new UserError(`Moment ${id} does not exist.`, 404);
  return { told: null, session: await sessionPage(store, planned) };
}
export const routinePage = async (store: Store, id: number): Promise<Opened> => ({ told: null, session: await sessionPage(store, id) });

async function told(store: Store, entry: Entry): Promise<Told> {
  const exercises = entry.planned ? await store.exercisesFor(entry.id) : [];
  return {
    ...entry,
    ...draw(entry, (await store.layouts()).get(normal(entry.type))),
    compared: exercises.length ? (await compare(store, exercises, entry.measures)).compared : [],
    words: (await store.linkedMessages("moment", entry.id)).map(({ id, text }) => ({ id, text })),
    photos: (await store.photos()).filter((p) => p.moment === entry.id).map(({ id, caption }) => ({ id, caption })).toReversed(),
  };
}
