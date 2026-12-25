import type { Store } from "../data/store.ts";

export interface Start {
  /** Nothing agreed or told yet: the person has just arrived. What a watch brought by itself does not count. */
  fresh: boolean;
  missing: string[];
}

/** How far the first conversation went, whichever day and whichever app it goes on in. */
export async function start(store: Store): Promise<Start> {
  const person = await store.person();
  const kinds = new Set((await store.documents()).map((d) => d.kind));
  const has = async (table: "program" | "planned" | "trait") => (await store.db.get(`SELECT 1 FROM ${table} WHERE person_id = ? LIMIT 1`, store.personId)) !== undefined;
  const program = await has("program");
  const missing = [
    !person.name && "what to call them (`person`)",
    !(person.born && person.height) && "date of birth and height (`person`)",
    !kinds.has("goal") && "what they want (document `goal`)",
    !kinds.has("constraints") && "what limits them: injuries, time, refusals (document `constraints`)",
    !kinds.has("portrait") && "the portrait they read and correct (document `portrait`)",
    !program && "the program they agree on (`program`)",
  ].filter((x) => x !== false);
  return { fresh: !person.name && !kinds.size && !program && !(await has("planned")) && !(await has("trait")), missing };
}
