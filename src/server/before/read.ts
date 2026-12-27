import type { Row } from "../data/load.ts";
import type { Language } from "../../languages/index.ts";
import type { Author, Pain, Person } from "../data/model.ts";
import type { AgreedSession } from "../data/model.ts";
import type { Exercise, LayoutSpec, Reduction } from "../data/schemas.ts";
import type { Card } from "../training/cards.ts";

/** The tables of a nightly copy, by name, as they were before 2.0. */
export type Copy = Record<string, Row[]>;

export interface OldEntry {
  id: number;
  type: string;
  title: string;
  day: string;
  end_day: string | null;
  time: string | null;
  text: string;
  data: { gear?: Record<string, string>; checked?: boolean; dishes?: { name: string; portions: number }[]; kind?: string } & Row;
  estimated: boolean;
  planned_id: number | null;
  replaced_by: number | null;
  uid: string | null;
  created_at: string;
  auto: "day" | "activity" | "waiting" | null;
}
interface OldAmount {
  name: string;
  subject?: string;
  value: number;
  low?: number;
  high?: number;
  group?: number;
}
interface OldChoice {
  if: string;
  title: string;
  rest?: boolean;
  duration?: string;
  aim?: string;
  content?: string;
  exercises?: Exercise[];
  measures?: OldAmount[];
}
export interface OldProgram {
  title: string;
  summary?: string;
  from?: string;
  to?: string;
  sessions?: OldSession[];
  phases?: { title: string; from?: string; to?: string; text?: string }[];
  blocks?: ({ type: "text"; title: string; body: string } | { type: "list"; title: string; items: string[] } | { type: "table"; title: string; columns: string[]; rows: string[][] })[];
}
export type OldSession = Omit<AgreedSession, "id">;
interface OldDish {
  also?: string[];
  portion?: string;
  measures?: OldAmount[];
  note?: string;
}
export interface OldPlanned {
  id: number;
  title: string;
  type: string;
  start_day: string;
  end_day: string;
  time: string | null;
  content: string;
  silence: "done" | "optional" | "unknown";
  said: "confirmed" | "not_done" | "cancelled" | null;
  exercises: Exercise[];
  why: string;
  choices: OldChoice[];
  chosen: number | null;
  aim: string | null;
  duration: string | null;
  instead_of: string | null;
}
export interface OldMeasure {
  id: number;
  name: string;
  subject: string | null;
  unit: string;
  description: string;
  aliases: string[];
  daily: Reduction;
  domain: string | null;
  part: string | null;
}
export interface OldValue {
  id: number;
  measure_id: number;
  entry_id: number | null;
  planned_id: number | null;
  value: number;
  low: number | null;
  high: number | null;
  series: number | null;
  guessed: boolean | null;
}
interface OldEvent {
  id: number;
  title: string;
  type: string;
  start_day: string;
  end_day: string | null;
  effect: "pause" | "lighter" | "adapt" | "none";
  feeling: "good" | "low" | null;
  note: string;
  ask_on: string | null;
  ask: string;
  pain: Pain | null;
  about: "sport" | "nutrition" | "both" | null;
}
interface OldDocument {
  id: number;
  kind: string;
  title: string;
  load: "always" | "session" | "search";
  active: boolean;
  from_day: string | null;
  to_day: string | null;
  review_on: string | null;
  to_rewrite: boolean;
}

export interface Old {
  person: (Omit<Person, "language" | "goals"> & { language: Language; goals: { title: string; strength: boolean; measures: { id: number; better: "up" | "down" | null }[] }[] })[];
  message: { id: number; uid: string; at: string; session: string; source: "person" | "scheduled" | "watch"; text: string; state: "pending" | "handled" | "nothing" }[];
  message_link: { message_id: number; kind: "entry" | "planned" | "document" | "event"; ref: number }[];
  planned: OldPlanned[];
  entry: OldEntry[];
  measure: OldMeasure[];
  measure_value: OldValue[];
  target: { measure_id: number; value: number; max: number | null; per: "day" | "week" | "month" | null; by_day: string | null; start_day: string }[];
  day_coverage: { day: string; domain: string; state: "complete" | "partial" }[];
  document: OldDocument[];
  document_version: { id: number; document_id: number; body: string; author: Author; at: string }[];
  photo: { id: number; mime: string; day: string; caption: string; entry_id: number | null; created_at: string }[];
  view: Row[];
  layout: { type: string; spec: LayoutSpec | null }[];
  program: { id: number; spec: OldProgram; why: string; at: string }[];
  exercise: { id: number; name: string; data: Omit<Card, "name"> }[];
  dish: { id: number; name: string; data: OldDish }[];
  event: OldEvent[];
  trait: { id: number; topic: string; name: string; value: string; author: Author; at: string; about: "sport" | "nutrition" | "both" | null }[];
  morning: { day: string; at: string; text: string; idea: string; undone: boolean }[];
  source_seen: { uid: string }[];
  backup_run: Row[];
  reminder: { day: string; event_id: number; ask_on: string }[];
}

/** What a row of an older version lacks. */
const DEFAULTS: { [T in keyof Old]?: Partial<Old[T][number]> } = {
  person: { language: "fr", born: null, sex: null, height: null, shape: null, body: true, watch: "always", watch_exercises: true, morning: null, meeting: null, goals: [] },
  planned: { exercises: [], why: "", choices: [], chosen: null, aim: null, duration: null, instead_of: null },
  measure: { part: null },
  measure_value: { guessed: null },
  target: { max: null },
  event: { ask: "", pain: null, about: null },
  trait: { about: null },
};
const TABLES = [
  "person", "message", "message_link", "planned", "entry", "measure", "measure_value", "target", "day_coverage", "document", "document_version",
  "photo", "view", "layout", "program", "exercise", "dish", "event", "trait", "morning", "source_seen", "backup_run", "reminder",
] as const satisfies (keyof Old)[];

const byId = (a: Row, b: Row) => (a.id as number) - (b.id as number);

/** The same tables, whatever the version that wrote the copy. */
export function read(copy: Copy): Old {
  // Copies made before 1.3 keep what was erased under another name.
  const seen = copy.source_seen ?? (copy.garmin_seen ?? []).map((r) => ({ uid: String(r.uid).replace(/^garmin-measure-/, "measure-") }));
  const old = Object.fromEntries(TABLES.map((table) => {
    const rows = (table === "source_seen" ? seen : (copy[table] ?? [])).map((row) => ({ ...DEFAULTS[table], ...row }));
    return [table, "id" in (rows[0] ?? {}) ? rows.sort(byId) : rows];
  })) as unknown as Old;
  for (const e of old.entry) e.auto ??= e.uid === null || e.uid === undefined ? null : "day";
  return old;
}
