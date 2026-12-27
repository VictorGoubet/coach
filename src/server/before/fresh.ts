import { type Language, LANGUAGES } from "../../languages/index.ts";
import { type Row, type Rows, TABLES, type Table } from "../data/load.ts";
import { normal } from "../data/vocabulary.ts";
import { localDay } from "../time.ts";
import type { Old } from "./read.ts";

export interface Label {
  id: number;
  kind: string;
  name: string;
  key: string;
  code: string | null;
  aliases: string[];
  area: "sport" | "food" | "body" | "life" | null;
  unit: string | null;
  daily: string | null;
  card: Row;
}
type Code = keyof (typeof LANGUAGES)[Language]["labels"];

/** What a thing was, whole. Null when the write made it, empty when nobody knows any more. */
export type Was = { row: Row; value?: Row[]; step?: Row[]; tag?: number[] } | Record<string, never> | null;

export interface Report {
  /** What has no place in the new model, by reason. */
  left_out: Record<string, number>;
  /** Measures whose figures were brought to one unit. */
  converted_units: string[];
  /** Two names of one thing, whose figures are now together. */
  merged: string[];
  /** Loads lifted on another machine than the usual one, now on their own. */
  other_gear: string[];
}

/** The rows of the new model, as they are made. */
export class Fresh {
  readonly rows = Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Rows;
  readonly report: Report = { left_out: {}, converted_units: [], merged: [], other_gear: [] };
  readonly old: Old;
  readonly today: string;
  readonly language: Language;
  private readonly labels = new Map<string, Label>();
  private readonly saves = new Map<string, number>();
  private readonly logged = new Set<string>();

  constructor(old: Old, today: string) {
    this.old = old;
    this.today = today;
    this.language = old.person[0]?.language ?? "fr";
  }
  get words() {
    return LANGUAGES[this.language];
  }
  /** The day it was where they live. */
  dayOf(at: string): string {
    return localDay(new Date(at), this.old.person[0]?.timezone ?? "Europe/Paris");
  }

  /** Adds a row, and gives it the next number of its table. */
  add(table: Table, row: Row): number {
    const id = this.rows[table].length + 1;
    this.rows[table].push({ id, ...row });
    return id;
  }
  leave(reason: string, count = 1): void {
    if (count) this.report.left_out[reason] = (this.report.left_out[reason] ?? 0) + count;
  }

  /** The label of that name, made if needed. What is given completes what is missing. */
  label(kind: string, name: string, { code, aliases = [], card = {}, ...more }: Partial<Omit<Label, "id" | "kind" | "name" | "key">> = {}): Label {
    const key = normal(name);
    const known = this.labels.get(`${kind} ${key}`) ?? (code ? this.coded(kind, code) : undefined);
    if (!known) {
      const row: Label = { id: this.rows.label.length + 1, kind, name, key, code: code && !this.coded(kind, code) ? code : null, aliases: [], area: null, unit: null, daily: null, ...more, card };
      this.rows.label.push(row as unknown as Row);
      this.labels.set(`${kind} ${key}`, row);
      if (row.code) this.labels.set(`${kind}#${row.code}`, row);
      return this.also(row, aliases);
    }
    if (code && !known.code && !this.coded(kind, code)) this.labels.set(`${kind}#${(known.code = code)}`, known);
    known.area ??= more.area ?? null;
    known.card = { ...card, ...known.card };
    return this.also(known, [name, ...aliases]);
  }
  coded(kind: string, code: string): Label | undefined {
    return this.labels.get(`${kind}#${code}`);
  }
  /** One the application names by itself. */
  own(kind: string, code: Code, more: Partial<Label> = {}): Label {
    return this.coded(kind, code) ?? this.label(kind, this.words.labels[code], { code, ...more });
  }
  also(label: Label, names: string[]): Label {
    for (const n of names) if (normal(n) !== label.key && !label.aliases.some((a) => normal(a) === normal(n))) label.aliases.push(n);
    return label;
  }
  ofKind(kind: string): Label[] {
    return (this.rows.label as unknown as Label[]).filter((l) => l.kind === kind);
  }

  inside(label: Label, parent: Label, main: boolean): void {
    if (label !== parent && !this.rows.label_in.some((x) => x.label === label.id && x.parent === parent.id)) this.rows.label_in.push({ label: label.id, parent: parent.id, main });
  }
  /** What it counts for, among that kind. */
  mainOf(label: number, kind: string): number | undefined {
    const parents = this.rows.label_in.filter((x) => x.label === label && x.main).map((x) => x.parent as number);
    return parents.find((id) => this.rows.label[id - 1]!.kind === kind);
  }

  /** What was written at one instant by one author was one write. Without an answer, it cannot be undone. */
  save(at: string, author: "coach" | "person"): number {
    const key = `${at} ${author}`;
    let id = this.saves.get(key);
    if (id === undefined) this.saves.set(key, (id = this.add("save", { at, author, hash: null, result: null, undone: false })));
    return id;
  }
  log(save: number, kind: Table, ref: number, was: Was): void {
    const key = `${save} ${kind} ${ref}`;
    if (!this.logged.has(key)) this.add("change", { save, kind, ref, was });
    this.logged.add(key);
  }
}
