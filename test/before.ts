import { convert } from "../src/server/before/convert.ts";
import type { Label } from "../src/server/before/fresh.ts";
import type { Copy } from "../src/server/before/read.ts";
import type { Row, Rows, Table } from "../src/server/data/load.ts";

/** The Wednesday every copy of these tests was made. */
export const TODAY = "2027-01-06";
const AT = "2027-01-01T08:00:00.000Z";

const EMPTY: Record<string, Row> = {
  person: { id: 1, name: "Léa", timezone: "Europe/Paris", language: "fr", goals: [] },
  message: { session: "s", source: "person", state: "handled", at: AT, text: "" },
  planned: { type: "", time: null, content: "", silence: "done", said: null, exercises: [], why: "", choices: [], chosen: null, aim: null, duration: null, instead_of: null },
  entry: { type: "", title: "", end_day: null, time: null, text: "", data: {}, estimated: false, planned_id: null, replaced_by: null, uid: null, created_at: AT, auto: null },
  measure: { subject: null, unit: "", description: "", aliases: [], daily: "sum", domain: null, part: null },
  measure_value: { entry_id: null, planned_id: null, low: null, high: null, series: null, guessed: null },
  target: { max: null, per: null, by_day: null, start_day: TODAY },
  document: { load: "session", active: true, from_day: null, to_day: null, review_on: null, to_rewrite: false },
  document_version: { author: "coach", at: AT },
  photo: { mime: "image/jpeg", caption: "", entry_id: null, created_at: AT },
  event: { type: "", end_day: null, effect: "none", feeling: null, note: "", ask_on: null, ask: "", pain: null, about: null },
  trait: { topic: "", author: "coach", at: AT, about: null },
  morning: { at: AT, text: "", idea: "", undone: false },
  program: { why: "", at: AT },
};

/** A copy made before 2.0, from the few things a test is about. */
export function copyOf({ person = {}, ...rows }: { person?: Row } & Record<string, Row | Row[]>): Copy {
  const copy: Copy = { person: [{ ...EMPTY.person, ...person }] };
  for (const [table, all] of Object.entries(rows)) copy[table] = (all as Row[]).map((row, i) => ({ ...(["message_link", "target", "source_seen", "layout"].includes(table) ? {} : { id: i + 1 }), ...EMPTY[table], ...row }));
  for (const m of copy.message ?? []) m.uid ??= `m${m.id}`;
  return copy;
}

export interface Seen {
  rows: Rows;
  report: ReturnType<typeof convert>["report"];
  wrong: string[];
  all: (table: Table, where?: Row) => Row[];
  one: (table: Table, where?: Row) => Row;
  label: (kind: string, name: string) => Label;
  /** Figures in words: "distance / course à pied = 10". */
  figures: (where?: Row) => string[];
}

/** The same copy, converted, with what reads it easily. */
export function converted(copy: Copy, today = TODAY): Seen {
  const { rows, report, wrong } = convert(copy, today);
  const all: Seen["all"] = (table, where = {}) => rows[table].filter((r) => Object.entries(where).every(([k, v]) => r[k] === v));
  const one: Seen["one"] = (table, where) => {
    const found = all(table, where);
    if (found.length !== 1) throw new Error(`${found.length} rows of ${table}: ${JSON.stringify(found)}`);
    return found[0]!;
  };
  const name = (id: unknown) => rows.label.find((l) => l.id === id)?.name;
  return {
    rows, report, wrong, all, one,
    label: (kind, n) => one("label", { kind, name: n }) as unknown as Label,
    figures: (where) => all("value", where).map((v) => `${name(v.measure)}${v.of ? ` / ${name(v.of)}` : ""} = ${v.value}${v.low === null ? "" : ` [${v.low}, ${v.high}]`}`),
  };
}
