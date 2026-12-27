import { LANGUAGES } from "../../languages/index.ts";
import { type Meeting, TOPICS } from "../data/model.ts";
import type { Store } from "../data/store.ts";

export interface Start {
  /** Nothing agreed or told yet: the person has just arrived. What a watch brought by itself does not count. */
  fresh: boolean;
  /** The first meeting, until every subject was talked about or left aside and the program is agreed. Null once it is over, or when it never took place. */
  meeting: Meeting | null;
  missing: string[];
}

/** How far the first meeting went, whichever day and whichever app it goes on in. */
export async function start(store: Store): Promise<Start> {
  const person = await store.person();
  const documents = await store.documents();
  const kinds = new Set(documents.map((d) => d.kind));
  const program = (await store.routines()).length > 0 || (await store.notesOn("program")).length > 0;
  const missing = [
    !person.name && "what to call them (`person`)",
    !(person.born && person.height) && "date of birth and height (`person`)",
    !person.goals.length && "what they want (document `goal`)",
    !kinds.has("constraints") && "what limits them: injuries, time, refusals (document `constraints`)",
    !kinds.has("portrait") && "the portrait they read and correct (document `portrait`)",
    !program && "the program they agree on (`program`)",
  ].filter((x) => x !== false);
  const topics = TOPICS.map((key) => ({ key, state: person.meeting?.[key] ?? null }));
  const over = person.meeting ? topics.every((x) => x.state) && kinds.has("portrait") && program : documents.some((d) => d.load === "always") || person.goals.some((g) => g.text);
  return {
    fresh: !person.name && !person.meeting && !person.goals.length && !kinds.size && !program && !(await store.traits()).length && !(await store.db.get("SELECT 1 FROM moment WHERE planned LIMIT 1")),
    meeting: over ? null : { topics, count: topics.filter((x) => x.state).length },
    missing,
  };
}

/** Where the first meeting stands, for the coach to say it and go on. */
export async function describeMeeting(store: Store): Promise<string | undefined> {
  const { meeting, missing } = await start(store);
  if (!meeting) return undefined;
  const names = LANGUAGES[(await store.person()).language].meeting.topics;
  const left = meeting.topics.filter((x) => !x.state).map((x) => `${names[x.key]} (\`${x.key}\`)`);
  return `${meeting.count} of ${TOPICS.length} subjects done. ${left.length ? `Next: ${left.join(", ")}.` : "Every subject is done: close the meeting."}${missing.length ? ` Not saved yet: ${missing.join(", ")}.` : ""}`;
}
