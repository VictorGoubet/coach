import { isDeepStrictEqual } from "node:util";
import type { NamedValue } from "../data/model.ts";
import type { LayoutItem, LayoutSpec } from "../data/schemas.ts";

export interface Figure {
  name: string;
  value: number;
  unit: string;
  low: number | null;
  high: number | null;
}
export interface Row {
  subject: string | null;
  group: number | null;
  cells: (Figure | null)[];
}
export type Block =
  | { type: "figures" | "list"; figures: Figure[] }
  | { type: "table"; title?: string | undefined; columns: string[]; rows: Row[] }
  | { type: "bars"; title: string; bars: (Figure & { subject: string | null; group: number | null })[] }
  | { type: "text" };
/** An activity ready to draw. `others` holds what its layout leaves out, so that nothing is hidden. */
export interface Drawn {
  blocks: Block[];
  others: Block[];
}

const unique = <T>(values: T[]) => [...new Set(values)];
const figure = ({ name, value, unit, low, high }: NamedValue): Figure => ({ name, value, unit, low, high });

/** One figure for the whole activity, summed up the way the measure says for a day. */
function summary(measures: NamedValue[], name: string): Figure | null {
  const found = measures.filter((m) => m.name === name);
  if (found.length < 2) return found[0] ? figure(found[0]) : null;
  const values = found.map((m) => m.value);
  const sum = values.reduce((a, b) => a + b, 0);
  const value = { sum, mean: sum / values.length, min: Math.min(...values), max: Math.max(...values), last: values.at(-1)! }[found[0]!.daily];
  return { name, value, unit: found[0]!.unit, low: null, high: null };
}

function read(measures: NamedValue[], item: LayoutItem): Figure | null {
  if (typeof item === "string") return summary(measures, item);
  const [top, bottom] = [summary(measures, item.divide), summary(measures, item.by)];
  if (!top || !bottom?.value) return null;
  return { name: item.title, value: (top.value / bottom.value) * (item.times ?? 1), unit: item.unit, low: null, high: null };
}
const readAll = (measures: NamedValue[], items: LayoutItem[]) => items.flatMap((item) => read(measures, item) ?? []);

/** One row per subject and group: the sets of an exercise, the laps of a run, the problems of a wall. */
function table(measures: NamedValue[], names: string[], title?: string): Block {
  const columns = names.filter((name) => measures.some((m) => m.name === name));
  const rows = Map.groupBy(measures.filter((m) => columns.includes(m.name)), (m) => JSON.stringify([m.subject, m.group]));
  return {
    type: "table",
    title,
    columns,
    rows: [...rows.values()].flatMap((found) => {
      const byName = columns.map((name) => found.filter((m) => m.name === name));
      return Array.from({ length: Math.max(...byName.map((c) => c.length)) }, (_, i) => ({
        subject: found[0]!.subject, group: found[0]!.group, cells: byName.map((c) => (c[i] ? figure(c[i]) : null)),
      }));
    }),
  };
}

/** Names that speak of the same subjects share a table: sets by exercise in one, sets by muscle in another. */
function alike(measures: NamedValue[], names: string[]): string[][] {
  const tables: { names: string[]; subjects: Set<string | null> }[] = [];
  for (const name of names) {
    const subjects = measures.filter((m) => m.name === name).map((m) => m.subject);
    const near = tables.find((x) => subjects.some((s) => x.subjects.has(s)));
    if (near) near.names.push(name), subjects.forEach((s) => near.subjects.add(s));
    else tables.push({ names: [name], subjects: new Set(subjects) });
  }
  return tables.map((x) => x.names);
}

/** What anything looks like before the coach has learnt how to show it. */
function plain(measures: NamedValue[]): Block[] {
  const [once, repeated] = [[] as NamedValue[], [] as string[]];
  for (const [name, found] of Map.groupBy(measures, (m) => m.name)) found.length === 1 ? once.push(found[0]!) : repeated.push(name);
  // A name given once goes with the table when it says something of one of its rows.
  const subjects = new Set(measures.filter((m) => repeated.includes(m.name)).map((m) => m.subject));
  const inside = repeated.length ? once.filter((m) => m.subject !== null && subjects.has(m.subject)) : [];
  const figures = once.filter((m) => !inside.includes(m)).map((m) => ({ ...figure(m), name: m.subject ? `${m.name}, ${m.subject}` : m.name }));
  return [
    ...(figures.length ? [{ type: "list" as const, figures }] : []),
    ...alike(measures, repeated).map((names) => table(measures, [...names, ...inside.filter((m) => measures.some((x) => names.includes(x.name) && x.subject === m.subject)).map((m) => m.name)])),
  ];
}

const isEmpty = (block: Block) =>
  block.type === "table" ? !block.rows.length : block.type === "bars" ? !block.bars.length : block.type !== "text" && !block.figures.length;

export function draw({ type, measures: given }: { type: string; measures: NamedValue[] }, layout?: LayoutSpec | null): Drawn {
  // The distance of a run needs no reminder that it is about running.
  const measures = given.map((m) => (m.subject?.toLowerCase() === type.toLowerCase() ? { ...m, subject: null } : m));
  if (!layout) return { blocks: [{ type: "text" }, ...plain(measures)], others: [] };
  const shown = new Set<string>();
  const blocks = layout.blocks.map((b): Block => {
    switch (b.type) {
      case "text":
        return b;
      case "table":
        b.measures.forEach((name) => shown.add(name));
        return table(measures, b.measures, b.title);
      case "bars":
        shown.add(b.measure);
        return {
          type: "bars",
          title: b.title ?? b.measure,
          bars: measures.filter((m) => m.name === b.measure).map((m) => ({ ...figure(m), subject: m.subject, group: m.group })),
        };
      default:
        b.measures.forEach((item) => typeof item === "string" && shown.add(item));
        return { type: b.type, figures: readAll(measures, b.measures) };
    }
  });
  if (!blocks.some((b) => b.type === "text")) blocks.push({ type: "text" });
  return { blocks: blocks.filter((b) => !isEmpty(b)), others: plain(measures.filter((m) => !shown.has(m.name))) };
}

/** The few figures that sum an activity up in a list. */
export function card(measures: NamedValue[], layout?: LayoutSpec | null): Figure[] {
  const chosen = layout?.card ? readAll(measures, layout.card) : [];
  return chosen.length ? chosen : readAll(measures, unique(measures.map((m) => m.name))).slice(0, 3);
}

/** What is left of a layout once some measures are gone. Null when it says nothing any more. */
export function only({ card, blocks }: LayoutSpec, names: Set<string>): LayoutSpec | null {
  const known = (i: LayoutItem) => (typeof i === "string" ? names.has(i) : names.has(i.divide) && names.has(i.by));
  const left = blocks.flatMap((b): LayoutSpec["blocks"] => {
    if (b.type === "text") return [b];
    if (b.type === "bars") return known(b.measure) ? [b] : [];
    const block = b.type === "table" ? { ...b, measures: b.measures.filter(known) } : { ...b, measures: b.measures.filter(known) };
    return block.measures.length ? [block] : [];
  });
  const first = card?.filter(known) ?? [];
  return left.some((b) => b.type !== "text") || first.length || isDeepStrictEqual(left, blocks) ? { ...(first.length ? { card: first } : {}), blocks: left.length ? left : [{ type: "text" }] } : null;
}

/** The same layout, with the name of each measure changed. */
export function renamed(spec: LayoutSpec, change: (name: string) => string): LayoutSpec {
  const item = (i: LayoutItem): LayoutItem => (typeof i === "string" ? change(i) : { ...i, divide: change(i.divide), by: change(i.by) });
  const blocks = spec.blocks.map((b): LayoutSpec["blocks"][number] =>
    b.type === "text" ? b : b.type === "bars" ? { ...b, title: b.title ?? b.measure, measure: change(b.measure) } : b.type === "table" ? { ...b, measures: b.measures.map(change) } : { ...b, measures: b.measures.map(item) },
  );
  return { ...spec, ...(spec.card ? { card: spec.card.map(item) } : {}), blocks };
}
