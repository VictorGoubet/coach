import { type Db, inOrder } from "./db.ts";

/** What the person owns, in an order that respects the links between tables. */
export const TABLES = [
  "person", "save", "message", "label", "label_in", "routine", "moment", "step", "seen", "value", "goal", "target", "note", "tag", "photo", "change", "backup_run", "reminder",
] as const;
export type Table = (typeof TABLES)[number];
export type Row = Record<string, unknown>;
export type Rows = Record<Table, Row[]>;

const SEARCHED = new Set<Table>(["message", "moment", "note"]);

/** Writes rows with the numbers they have. What a row does not say takes its usual value. */
export async function load(db: Db, table: Table, rows: Row[]): Promise<void> {
  // One statement for all that say the same things: a row may name another one of its table.
  await inOrder([...Map.groupBy(rows, (r) => Object.keys(r).sort().join())], async ([keys, all]) => {
    const columns = keys.split(",").filter((k) => k !== "words").map((k) => `"${k}"`);
    const words = SEARCHED.has(table);
    await db.all(
      `INSERT INTO ${table} (${[...columns, ...(words ? ["words"] : [])].join(", ")})
       SELECT ${[...columns.map((c) => `r.${c}`), ...(words ? ["to_tsvector('simple', coalesce(j->>'words', ''))"] : [])].join(", ")}
       FROM jsonb_array_elements(?::jsonb) j, jsonb_populate_record(NULL::${table}, j - 'words') r`,
      JSON.stringify(all),
    );
  });
  if (rows.some((r) => "id" in r) && table !== "person")
    await db.all(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT coalesce(max(id), 0) + 1 FROM ${table}), false)`);
}
