import { mkdirSync } from "node:fs";
import { type Database, embedded, postgres } from "./db.ts";

/** A Postgres server if there is one, otherwise a database inside this process, kept in a folder. */
export async function openDatabase({ DATABASE_URL, COACH_DATA = "data" }: NodeJS.ProcessEnv): Promise<{ database: Database; close: () => Promise<void> }> {
  if (DATABASE_URL) return { database: postgres(DATABASE_URL), close: async () => {} };
  const { PGlite } = await import("@electric-sql/pglite");
  mkdirSync(COACH_DATA, { recursive: true, mode: 0o700 });
  const lite = await PGlite.create(`${COACH_DATA}/pg`);
  return { database: await embedded(lite), close: () => lite.close() };
}
