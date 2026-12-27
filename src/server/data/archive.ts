import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { createGunzip, createGzip } from "node:zlib";
import { convert } from "../before/convert.ts";
import type { Copy } from "../before/read.ts";
import { localDay } from "../time.ts";
import { type Database, type Db, type Value, inOrder } from "./db.ts";
import { cleanImage } from "./image.ts";
import { type Row, type Rows, TABLES, load } from "./load.ts";
import { withWords } from "./words.ts";

/** The shape of a copy. Those of before 2.0 have none, and one table under each name. */
const FORMAT = 2;
/** `words` is computed again on the way back; photos travel as files. */
const LEFT_OUT = new Set(["bytes", "words"]);
const BLOCK = 512;

function tarHeader(name: string, size: number): Buffer {
  const header = Buffer.alloc(BLOCK);
  const field = (value: string, at: number) => header.write(value, at, "ascii");
  field(name, 0);
  field("0000600\0", 100);
  field("0000000\0", 108);
  field("0000000\0", 116);
  field(`${size.toString(8).padStart(11, "0")}\0`, 124);
  field(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, "0")}\0`, 136);
  field("        0", 148);
  field("ustar\x0000", 257);
  field(`${header.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0")}\0 `, 148);
  return header;
}
const padding = (size: number) => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);

/** Everything the person owns, as it was at one instant, in open formats: one JSON file, and the photos one at a time. */
export function exportArchive(database: Database, photos = true): ReadableStream {
  async function* files() {
    const tables = await database.use((db) =>
      db.transaction(async () => {
        await db.all("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        const tables = {} as Rows;
        for (const table of TABLES) {
          const columns = await db.all<{ name: string }>(
            "SELECT column_name AS name FROM information_schema.columns WHERE table_name = ? AND table_schema = current_schema() ORDER BY ordinal_position", table,
          );
          const kept = columns.map((c) => c.name).filter((c) => !LEFT_OUT.has(c));
          tables[table] = await db.all(`SELECT ${kept.map((c) => `"${c}"`).join(", ")} FROM ${table} ORDER BY ${kept.length > 1 ? "1, 2" : "1"}`);
        }
        return tables;
      }),
    );
    yield ["coach.json", Buffer.from(JSON.stringify({ format: FORMAT, tables }, null, 1))] as const;
    if (!photos) return;
    for (const { id, mime } of tables.photo as { id: number; mime: string }[]) {
      const row = await database.use((db) => db.get<{ bytes: Uint8Array }>("SELECT bytes FROM photo WHERE id = ?", id));
      if (row) yield [`photos/${id}.${mime.split("/")[1]}`, Buffer.from(row.bytes)] as const;
    }
  }
  async function* tar() {
    for await (const [name, content] of files()) {
      yield tarHeader(name, content.length);
      yield content;
      yield padding(content.length);
    }
    yield Buffer.alloc(2 * BLOCK);
  }
  const source = Readable.from(tar());
  const zipped = createGzip();
  source.on("error", (error) => zipped.destroy(error));
  return Readable.toWeb(source.pipe(zipped)) as ReadableStream;
}

/** What a copy says, whatever the version that made it. */
function read(copy: { format: number; tables: Rows } | Copy): Rows {
  if (!("format" in copy)) {
    const { rows, wrong } = convert(copy, localDay(new Date(), String(copy.person?.[0]?.timezone ?? "UTC")));
    if (wrong.length) throw new Error(`This copy does not add up once brought to today's tables: ${wrong.join("; ")}.`);
    return rows;
  }
  if (copy.format !== FORMAT) throw new Error("This copy was made by a later version: update the application first.");
  const { tables } = copy as { tables: Rows };
  withWords(tables);
  return tables;
}

/** Puts an archive back into an empty database. */
export async function restoreArchive(database: Database, archive: Buffer): Promise<{ moments: number; photos: number }> {
  const tar = await buffer(Readable.from([archive]).pipe(createGunzip()));
  const files = new Map<string, Buffer>();
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0; ) {
    const text = (from: number, to: number) => tar.toString("ascii", at + from, at + to).replace(/[\0 ].*$/s, "");
    const size = parseInt(text(124, 136), 8);
    files.set(text(0, 100), tar.subarray(at + BLOCK, at + BLOCK + size));
    at += BLOCK + size + padding(size).length;
  }
  const rows = read(JSON.parse(files.get("coach.json")!.toString()));
  // The daily copies leave photos out.
  const kept = rows.photo.flatMap((row) => { const file = files.get(`photos/${row.id}.${String(row.mime).split("/")[1]}`); return file ? [{ row, bytes: cleanImage(file)?.bytes ?? file }] : []; });
  return database.use((db) =>
    db.transaction(async () => {
      if (await db.get("SELECT 1 FROM message UNION ALL SELECT 1 FROM moment UNION ALL SELECT 1 FROM note UNION ALL SELECT 1 FROM label LIMIT 1"))
        throw new Error("This database already holds data. Restore into an empty one.");
      await db.all("DELETE FROM person");
      await inOrder([...TABLES], async (table) => {
        if (table !== "photo") return load(db, table, rows[table]);
        await inOrder(kept, ({ row, bytes }) => insertPhoto(db, row, bytes));
        await db.all("SELECT setval(pg_get_serial_sequence('photo', 'id'), (SELECT coalesce(max(id), 0) + 1 FROM photo), false)");
      });
      return { moments: rows.moment.length, photos: kept.length };
    }),
  );
}
const insertPhoto = (db: Db, row: Row, bytes: Uint8Array) => {
  const all = { ...row, bytes };
  return db.all(`INSERT INTO photo (${Object.keys(all).join(", ")}) VALUES (${Object.keys(all).map(() => "?").join(", ")})`, ...(Object.values(all) as Value[]));
};
