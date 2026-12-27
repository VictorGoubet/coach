import { LANGUAGES } from "../../languages/index.ts";
import { type Db, inOrder } from "../data/db.ts";
import { type Row, TABLES, load } from "../data/load.ts";
import { SCHEMA } from "../data/schema.ts";
import { UserError } from "../data/schemas.ts";
import { localDay } from "../time.ts";
import { convert } from "./convert.ts";
import type { Report } from "./fresh.ts";
import type { Copy } from "./read.ts";
import { BEFORE } from "./tables.ts";

/** Those that change. The rest is the same before and after. */
const MOVED = [
  "person", "message", "message_link", "planned", "entry", "measure", "measure_value", "exercise", "dish", "target", "day_coverage", "document", "document_version",
  "view", "layout", "program", "event", "trait", "morning", "search_index", "save_log", "reminder", "source_seen", "backup_run",
];
/** They stay whole in a schema of their own, until the server starts again. An older version that starts again finds a view where it wants a table, and fails instead of writing beside. */
const MOVE = `
CREATE SCHEMA old;
CREATE TABLE old.photo_entry AS SELECT id, entry_id FROM photo;
ALTER TABLE photo DROP COLUMN person_id, DROP COLUMN entry_id;
${MOVED.map((t) => `ALTER TABLE ${t} SET SCHEMA old;`).join("\n")}
CREATE VIEW entry AS SELECT 'moved'::text AS state;
`;

/** Several statements at once, without arguments. */
export type Run = (script: string) => Promise<unknown>;

/** What a copy holds of the tables of before 2.0. */
export async function tablesOf(db: Db): Promise<Copy> {
  const copy: Copy = {};
  await inOrder(["photo", ...MOVED.filter((t) => t !== "save_log" && t !== "search_index")], async (table) => {
    const columns = await db.all<{ name: string }>("SELECT column_name AS name FROM information_schema.columns WHERE table_name = ? AND table_schema = current_schema() AND column_name <> 'bytes' ORDER BY ordinal_position", table);
    copy[table] = await db.all<Row>(`SELECT ${columns.map((c) => `"${c.name}"`).join(", ")} FROM ${table} ORDER BY 1`);
  });
  return copy;
}

/** Brings a database of before 2.0 to the tables of today, all or nothing: to be called inside a transaction. Null when there was nothing to bring: what a start before moved apart is then erased. */
export async function upgrade(db: Db, run: Run, now = new Date()): Promise<Report | null> {
  const found = (await db.get<{ older: boolean; moved: boolean }>("SELECT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('entry') AND relkind = 'r') AS older, to_regclass('old.photo_entry') IS NOT NULL AS moved"))!;
  if (!found.older) {
    if (found.moved) await run("DROP SCHEMA old CASCADE");
    return null;
  }
  await run(BEFORE);
  const copy = await tablesOf(db);
  const { rows, report, wrong } = convert(copy, localDay(now, String(copy.person![0]!.timezone)));
  await run(MOVE);
  await run(SCHEMA);
  await run("ALTER TABLE photo ADD COLUMN moment INTEGER REFERENCES moment(id) ON DELETE SET NULL; DELETE FROM person;");
  await inOrder(TABLES.filter((t) => t !== "photo"), (table) => load(db, table, rows[table]));
  await db.all("UPDATE photo SET moment = p.moment FROM jsonb_to_recordset(?::jsonb) AS p(id INTEGER, moment INTEGER) WHERE p.id = photo.id", JSON.stringify(rows.photo.map(({ id, moment }) => ({ id, moment }))));
  await inOrder([...TABLES], async (table) => {
    const { n } = (await db.get<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))!;
    if (n !== rows[table].length) wrong.push(`${table}: ${rows[table].length} to write, ${n} written`);
  });
  if (wrong.length) {
    console.error(JSON.stringify({ level: "error", message: "the upgrade to 2.0 does not add up", wrong }));
    throw new UserError(`${LANGUAGES.en.errors.not_moved} What does not add up is in the logs.`, 503, "not_moved");
  }
  return report;
}
