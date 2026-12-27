import type { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { type Run, upgrade } from "../before/upgrade.ts";
import { SCHEMA } from "./schema.ts";

export type Value = string | number | boolean | null | Uint8Array;

interface Connection {
  query(sql: string, args: Value[]): Promise<{ rows: unknown[] }>;
}

/** One connection, with `?` placeholders and nested transactions. */
export class Db {
  private readonly connection: Connection;
  private depth = 0;
  /** How many times something may have changed: what was read before is then out of date. */
  changes = 0;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  async all<T = Record<string, unknown>>(sql: string, ...args: Value[]): Promise<T[]> {
    if (/\b(INSERT|UPDATE|DELETE|ROLLBACK)\b/i.test(sql)) this.changes++;
    let n = 0;
    // Postgres cannot store the NUL character, and one in a message must not block it for ever.
    const clean = args.map((a) => (typeof a === "string" ? a.replaceAll("\0", "") : a));
    return (await this.connection.query(sql.replace(/\?/g, () => `$${++n}`), clean)).rows as T[];
  }
  async get<T = Record<string, unknown>>(sql: string, ...args: Value[]): Promise<T | undefined> {
    return (await this.all<T>(sql, ...args))[0];
  }

  /** All or nothing. Inside another transaction, a failure only undoes this one. */
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    const [begin, commit, rollback] =
      this.depth === 0
        ? ["BEGIN", "COMMIT", "ROLLBACK"]
        : [`SAVEPOINT s${this.depth}`, `RELEASE s${this.depth}`, `ROLLBACK TO s${this.depth}`];
    await this.all(begin);
    this.depth++;
    try {
      const result = await work();
      await this.all(commit);
      return result;
    } catch (error) {
      await this.all(rollback);
      throw error;
    } finally {
      this.depth--;
    }
  }
}

/** Brings a database to the tables of today, one server at a time. */
async function prepare(db: Db, run: Run): Promise<void> {
  await db.transaction(async () => {
    await db.all("SELECT pg_advisory_xact_lock(4213, 0)");
    await upgrade(db, run);
    await run(SCHEMA);
  });
}

/** Lends a connection for the time of some work. */
export interface Database {
  use<T>(work: (db: Db) => Promise<T>): Promise<T>;
}

export function postgres(url: string, onPool: (pool: pg.Pool) => void = () => {}): Database {
  const pool = new pg.Pool({ connectionString: url, max: 4, idleTimeoutMillis: 5_000, connectionTimeoutMillis: 7_000 });
  // A sleeping database closes idle connections: the next request simply opens another.
  pool.on("error", (error) => console.warn(JSON.stringify({ level: "warn", message: "idle connection lost", error: error.message })));
  onPool(pool);
  let ready: Promise<void> | undefined;
  const start = async () => {
    const client = await pool.connect();
    try {
      await prepare(new Db(client), (script) => client.query(script));
      client.release();
    } catch (error) {
      client.release(true);
      throw error;
    }
  };
  return {
    async use(work) {
      ready ??= start();
      await ready.catch((error: unknown) => {
        ready = undefined;
        throw error;
      });
      const client = await pool.connect();
      let broken = false;
      try {
        return await work(new Db(client));
      } catch (error) {
        // A dropped connection must not go back to the pool.
        broken = !("status" in (error as object));
        throw error;
      } finally {
        client.release(broken);
      }
    },
  };
}

/** Postgres inside the process, for tests and local use. It has a single connection, so work takes turns. */
export async function embedded(postgresLite: PGlite): Promise<Database> {
  await prepare(new Db(postgresLite), (script) => postgresLite.exec(script));
  let last: Promise<unknown> = Promise.resolve();
  return {
    use(work) {
      const turn = last.then(() => work(new Db(postgresLite)));
      last = turn.catch(() => {});
      return turn;
    },
  };
}

/** One at a time: they share a connection. */
export async function inOrder<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (const item of items) results.push(await work(item));
  return results;
}
