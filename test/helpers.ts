import { after } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { type Database, Db, embedded, postgres } from "../src/server/data/db.ts";
import { Store } from "../src/server/data/store.ts";

/** The address of a throwaway server, whose content is erased, to run the same tests on a real Postgres. */
const SERVER = process.env.COACH_TEST_POSTGRES;
const RESET = "DROP SCHEMA IF EXISTS old CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;";

let shared: Promise<PGlite> | undefined;
let client: Promise<pg.Client> | undefined;
after(async () => {
  await (await client)?.end();
  await (await shared)?.close();
});

async function emptyDatabase() {
  if (SERVER) {
    client ??= (async () => {
      const opened = new pg.Client(SERVER);
      await opened.connect();
      return opened;
    })();
    const direct = await client;
    await direct.query(RESET);
    const database = postgres(SERVER);
    await database.use(async () => {});
    return beside(database, new Db(direct));
  }
  const lite = await (shared ??= PGlite.create());
  await lite.exec(RESET);
  return beside(await embedded(lite), new Db(lite));
}
/** The store of a test outlives the requests it sends, which write through others: what they changed is read again. */
function beside(database: Database, db: Db): { database: Database; db: Db } {
  return { db, database: { use: (work) => database.use(work).finally(() => db.changes++) } };
}

/** An empty store with a clock the test can move. Starts on Thursday 24 December 2026, 10:00 in Paris. */
export async function fakeStore() {
  const { database, db } = await emptyDatabase();
  const clock = { now: new Date("2026-12-24T09:00:00Z") };
  const store = new Store(db, () => clock.now);
  let uid = 0;
  return {
    clock,
    database,
    store,
    on: (day: string, time = "09:00") => (clock.now = new Date(`${day}T${time}:00Z`)),
    say: async (text: string, session = "s1") => (await store.addMessage({ uid: `message-${++uid}`, session, text })).id,
    /** What happens when the server starts again. */
    restart: async () => {
      await (SERVER ? postgres(SERVER).use(async () => {}) : embedded(await shared!));
    },
    ids: (saved: Record<string, unknown>, key: string) => saved[key] as number[],
    /** Every word the database holds, whatever the table. */
    everything: async () => {
      const tables = await store.db.all<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'");
      const rows = [];
      for (const { name } of tables) rows.push(...(await store.db.all<{ row: string }>(`SELECT t::text AS row FROM ${name} t`)));
      return rows.map((r) => r.row).join("\n");
    },
  };
}

export const TOKEN = "t".repeat(40);
export const PASSWORD = "a long password";
/** The smallest thing shaped like a JPEG: one scan. */
export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
