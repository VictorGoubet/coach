import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { createGunzip, createGzip } from "node:zlib";
import type { Database, Value } from "./db.ts";
import { cleanImage } from "./image.ts";
import { indexable } from "./vocabulary.ts";

/** In an order that respects the links between tables. Sign-ins and failures are not the person's data. */
const TABLES = [
  "person", "message", "message_link", "planned", "entry", "measure", "measure_value", "target", "day_coverage",
  "document", "document_version", "photo", "view", "layout", "program", "exercise", "dish", "event", "trait", "morning", "search_index", "source_seen", "backup_run",
];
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
    const dump = await database.use((db) =>
      db.transaction(async () => {
        await db.all("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        const tables: Record<string, Record<string, unknown>[]> = {};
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
    yield ["coach.json", Buffer.from(JSON.stringify(dump, null, 1))] as const;
    if (!photos) return;
    for (const { id, mime } of dump.photo as { id: number; mime: string }[]) {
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

/** Puts an archive back into an empty database. */
export async function restoreArchive(database: Database, archive: Buffer): Promise<{ entries: number; photos: number }> {
  const tar = await buffer(Readable.from([archive]).pipe(createGunzip()));
  const files = new Map<string, Buffer>();
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0; ) {
    const text = (from: number, to: number) => tar.toString("ascii", at + from, at + to).replace(/[\0 ].*$/s, "");
    const size = parseInt(text(124, 136), 8);
    files.set(text(0, 100), tar.subarray(at + BLOCK, at + BLOCK + size));
    at += BLOCK + size + padding(size).length;
  }
  const dump = JSON.parse(files.get("coach.json")!.toString()) as Record<string, Record<string, unknown>[]>;
  // Copies made before 1.3 keep what was erased under another name.
  dump.source_seen ??= (dump.garmin_seen ?? []).map((r) => ({ uid: String(r.uid).replace(/^garmin-measure-/, "measure-") }));
  return database.use((db) =>
    db.transaction(async () => {
      if (await db.get("SELECT 1 FROM message UNION ALL SELECT 1 FROM entry UNION ALL SELECT 1 FROM document UNION ALL SELECT 1 FROM planned LIMIT 1"))
        throw new Error("This database already holds data. Restore into an empty one.");
      await db.all("DELETE FROM person");
      let photos = 0;
      for (const table of TABLES) {
        const replaced: [number, number][] = [];
        for (const row of dump[table] ?? []) {
          const extra: Record<string, unknown> = {};
          if (table === "photo") {
            const file = files.get(`photos/${row.id}.${String(row.mime).split("/")[1]}`);
            if (!file) continue; // The daily copies leave photos out.
            extra.bytes = cleanImage(file)?.bytes ?? file;
            photos++;
          }
          // An entry may be replaced by a later one, which does not exist yet.
          if (table === "entry" && row.replaced_by) replaced.push([row.id as number, row.replaced_by as number]);
          const full = { ...row, ...(table === "entry" ? { replaced_by: null } : {}), ...extra };
          const columns = Object.keys(full);
          const values = Object.values(full).map((v) => (v !== null && typeof v === "object" && !ArrayBuffer.isView(v) ? JSON.stringify(v) : v));
          await db.all(
            `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(", ")}${table === "search_index" ? ", words" : ""})
             VALUES (${columns.map(() => "?").join(", ")}${table === "search_index" ? ", to_tsvector('simple', ?)" : ""})`,
            ...(values as Value[]), ...(table === "search_index" ? [indexable(String(row.text))] : []),
          );
        }
        if (table === "entry") await db.all("UPDATE entry SET auto = 'day' WHERE uid IS NOT NULL AND auto IS NULL");
        for (const [id, by] of replaced) await db.all("UPDATE entry SET replaced_by = ? WHERE id = ?", by, id);
        if (await db.get("SELECT 1 FROM information_schema.columns WHERE table_name = ? AND column_name = 'id' AND is_identity = 'YES' AND table_schema = current_schema()", table))
          await db.all(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT coalesce(max(id), 0) + 1 FROM ${table}), false)`);
      }
      return { entries: dump.entry?.length ?? 0, photos };
    }),
  );
}
