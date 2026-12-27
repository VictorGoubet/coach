import type { Rows } from "../data/load.ts";
import { withWords } from "../data/words.ts";
import { check } from "./check.ts";
import { Fresh, type Report } from "./fresh.ts";
import { journal } from "./journal.ts";
import { names } from "./names.ts";
import { events, facts, goals, messages, notes, photos } from "./notes.ts";
import { type Copy, read } from "./read.ts";

export interface Converted {
  rows: Rows;
  report: Report;
  /** What does not add up. Empty when all is there. */
  wrong: string[];
}

/** The tables of before 2.0, as those of today. It reads nothing else, so the same copy always gives the same rows. */
export function convert(copy: Copy, today: string): Converted {
  const old = read(copy);
  const c = new Fresh(old, today);
  const named = names(c);
  const person = old.person[0];
  if (person) {
    const { name, timezone, language, born, sex, shape, body, watch, watch_exercises, morning, meeting } = person;
    c.rows.person.push({ id: 1, name, timezone, language, born, sex, shape, body, watch, watch_exercises, morning, meeting });
  }
  const done = journal(c, named);
  const event = events(c);
  goals(c, named);
  const { document } = notes(c);
  facts(c, named);
  messages(c, done, event, document);
  photos(c, done);
  c.leave("a card added to Today", old.view.length);
  c.rows.backup_run.push(...old.backup_run.map(({ id, at }) => ({ id, at })));
  c.rows.reminder.push(...old.reminder.flatMap(({ day, event_id, ask_on }) => (event.has(event_id) ? [{ day, moment: event.get(event_id)!, ask_on }] : [])));
  withWords(c.rows);
  return { rows: c.rows, report: c.report, wrong: check(old, c.rows) };
}
