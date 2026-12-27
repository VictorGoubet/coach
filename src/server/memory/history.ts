import type { Db, Value } from "../data/db.ts";
import type { Row } from "../data/load.ts";
import { UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { reword } from "../data/words.ts";

/** What belongs to each thing, and goes back with it. In an order that respects the links between tables. */
const PARTS = {
  person: [], label: ["label_in", "value"], routine: ["step", "value"], goal: ["target"], target: [], moment: ["step", "value", "tag"], note: ["tag"], value: [], photo: [],
} as const satisfies Record<string, ("label_in" | "step" | "value" | "tag" | "target")[]>;
export type Thing = keyof typeof PARTS;
const THINGS = Object.keys(PARTS) as Thing[];

/** What a dish or anything else is worth by itself belongs to it. The rest only names it. */
const mine = (kind: Thing, part: string, id: string) =>
  kind !== "label" ? `${kind} = ${id}` : part === "label_in" ? `label = ${id}` : `of = ${id} AND num_nonnulls(moment, routine, day) = 0`;

type Was = { row: Row; seen?: string[]; photo?: number[] } & Partial<Record<(typeof PARTS)[Thing][number], Row[]>>;

/** Who writes, under which number, and what it touched so far. */
export interface Write {
  store: Store;
  db: Db;
  id: number;
  author: "coach" | "person" | "source";
  today: string;
  touched: { kind: Thing; id: number }[];
}

/** Opens a write. All that is changed next can be put back together. */
export async function begin(store: Store, author: Write["author"], hash: string | null = null): Promise<Write> {
  const id = await store.insert("INSERT INTO save (at, author, hash) VALUES (?, ?, ?)", store.now().toISOString(), author, hash);
  return { store, db: store.db, id, author, today: await store.today(), touched: [] };
}

/** A thing as it is, with all that belongs to it. */
export async function whole(db: Db, kind: Thing, id: number): Promise<Was | undefined> {
  const columns = kind === "photo" ? "to_jsonb(t) - 'bytes'" : "to_jsonb(t) - 'words'";
  const parts = PARTS[kind].map((part) => `(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p), '[]') FROM ${part} p WHERE ${mine(kind, part, "t.id")}) AS ${part}`);
  const held = kind === "moment" ? ["ARRAY(SELECT uid FROM seen WHERE moment = t.id ORDER BY uid) AS seen", "ARRAY(SELECT id FROM photo WHERE moment = t.id ORDER BY id) AS photo"] : [];
  return db.get<Was>(`SELECT ${[`${columns} AS row`, ...parts, ...held].join(", ")} FROM ${kind} t WHERE t.id = ?`, id);
}

/** To call before a thing is changed or erased, or once it is made: what it was is kept once for each write. */
export async function log(w: Write, kind: Thing, id: number, made = false): Promise<void> {
  if (w.touched.some((x) => x.kind === kind && x.id === id)) return;
  const was = made ? null : await whole(w.db, kind, id);
  if (was === undefined) throw new UserError(`${kind} ${id} does not exist.`, 404);
  w.touched.push({ kind, id });
  await w.db.all("INSERT INTO change (save, kind, ref, was) VALUES (?, ?, ?, ?)", w.id, kind, id, was === null ? null : JSON.stringify(was));
}

/** Adds a row, and remembers this write made it. */
export async function add(w: Write, kind: Thing, row: Record<string, Value>): Promise<number> {
  const keys = Object.keys(row);
  const id = await w.store.insert(`INSERT INTO ${kind} (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`, ...Object.values(row));
  await log(w, kind, id, true);
  return id;
}
/** Changes some columns of a row, and remembers what they were. */
export async function set(w: Write, kind: Thing, id: number, row: Record<string, Value | undefined>): Promise<void> {
  const given = Object.entries(row).filter((e): e is [string, Value] => e[1] !== undefined);
  await log(w, kind, id);
  if (given.length) await w.db.all(`UPDATE ${kind} SET ${given.map(([k]) => `"${k}" = ?`).join(", ")} WHERE id = ?`, ...given.map(([, v]) => v), id);
}
export async function erase(w: Write, kind: Thing, id: number): Promise<void> {
  await log(w, kind, id);
  await w.db.all(`DELETE FROM ${kind} WHERE id = ?`, id);
}

const find = (db: Db, touched: Write["touched"]) => reword(db, ...(["moment", "note"] as const).map((kind) => touched.filter((x) => x.kind === kind).map((x) => x.id)) as [number[], number[]]);

/** Ends a write: the search finds what it changed, and what it answered makes it possible to undo. */
export async function close({ db, id, touched }: Write, result: object | null): Promise<void> {
  await find(db, touched);
  await db.all("UPDATE save SET result = ? WHERE id = ?", result && JSON.stringify(result), id);
}

/** Puts back all that a write touched, as it was, and its messages wait again. Refused when one of these things changed since. */
export async function undo(store: Store, id: number): Promise<void> {
  const { db } = store;
  const save = await db.get<{ undone: boolean; answered: boolean }>("SELECT undone, result IS NOT NULL AS answered FROM save WHERE id = ?", id);
  if (!save) throw new UserError(`Write ${id} does not exist.`, 404);
  if (save.undone) throw new UserError(`Write ${id} was already undone.`);
  if (!save.answered) throw new UserError(`Write ${id} cannot be undone: what it changed is no longer known. Change it by hand.`);
  const moved = await db.get<{ kind: string; ref: number }>(
    "SELECT c.kind, c.ref FROM change c WHERE c.save = ? AND EXISTS (SELECT 1 FROM change o JOIN save w ON w.id = o.save WHERE o.kind = c.kind AND o.ref = c.ref AND o.save <> c.save AND o.id > c.id AND NOT w.undone) LIMIT 1", id,
  );
  if (moved) throw new UserError(`Write ${id} cannot be undone: ${moved.kind} ${moved.ref} changed again since. Undo what came after first, or change it by hand.`, 409);
  const changes = await db.all<{ kind: Thing; ref: number; was: Was | null }>("SELECT kind, ref, was FROM change WHERE save = ? ORDER BY id", id);
  const kept = THINGS.flatMap((kind) => changes.flatMap((c) => (c.kind === kind && c.was?.row ? [{ ...c, was: c.was }] : [])));
  for (const { kind, ref, was } of kept) for (const part of PARTS[kind]) if (was[part]) await db.all(`DELETE FROM ${part} WHERE ${mine(kind, part, "?")}`, ref);
  for (const kind of THINGS.toReversed()) {
    const made = changes.filter((c) => c.kind === kind && c.was === null).map((c) => c.ref);
    if (made.length) await db.all(`DELETE FROM ${kind} WHERE id IN (${made.join(", ")}) ${kind === "label" ? `AND NOT ${USED}` : ""}`);
  }
  for (const { kind, ref, was } of kept.toSorted((a, b) => Number(Boolean(a.was.row.one_of)) - Number(Boolean(b.was.row.one_of)))) {
    const keys = Object.keys(was.row).map((k) => `"${k}"`).join(", ");
    const row = `SELECT ${keys} FROM jsonb_populate_record(NULL::${kind}, ?::jsonb)`;
    const there = await db.get(`SELECT 1 FROM ${kind} WHERE id = ?`, ref);
    if (there) await db.all(`UPDATE ${kind} SET (${keys}) = (${row}) WHERE id = ?`, JSON.stringify(was.row), ref);
    else if (kind !== "photo") await db.all(`INSERT INTO ${kind} (${keys}) ${row}`, JSON.stringify(was.row));
  }
  for (const { kind, ref, was } of kept) {
    for (const part of PARTS[kind]) if (was[part]?.length) await db.all(`INSERT INTO ${part} SELECT * FROM jsonb_populate_recordset(NULL::${part}, ?::jsonb)`, JSON.stringify(was[part]));
    if (was.seen?.length) await db.all("UPDATE seen SET moment = ? WHERE uid IN (SELECT jsonb_array_elements_text(?::jsonb))", ref, JSON.stringify(was.seen));
    if (was.photo?.length) await db.all(`UPDATE photo SET moment = ? WHERE id IN (${was.photo.join(", ")})`, ref);
  }
  await db.all("UPDATE save SET undone = true, hash = NULL WHERE id = ?", id);
  await db.all("UPDATE message m SET state = 'pending' WHERE ? = ANY(m.saves) AND NOT EXISTS (SELECT 1 FROM save w WHERE w.id = ANY(m.saves) AND NOT w.undone)", id);
  await find(db, kept.map((c) => ({ kind: c.kind, id: c.ref })));
}

/** Something else still goes by this name. */
export const USED = `(
  EXISTS (SELECT 1 FROM moment WHERE type = label.id) OR EXISTS (SELECT 1 FROM routine WHERE type = label.id) OR EXISTS (SELECT 1 FROM step WHERE thing = label.id) OR EXISTS (SELECT 1 FROM note WHERE topic = label.id)
  OR EXISTS (SELECT 1 FROM value v WHERE v.measure = label.id OR (v.of = label.id AND num_nonnulls(v.moment, v.routine, v.day) > 0)) OR EXISTS (SELECT 1 FROM target t WHERE label.id IN (t.measure, t.of))
  OR EXISTS (SELECT 1 FROM tag WHERE tag.label = label.id) OR EXISTS (SELECT 1 FROM label_in i WHERE i.parent = label.id))`;
