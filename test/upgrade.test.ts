import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { BEFORE } from "../src/server/before/tables.ts";
import { upgrade } from "../src/server/before/upgrade.ts";
import { Db } from "../src/server/data/db.ts";
import { SCHEMA } from "../src/server/data/schema.ts";
import { Store } from "../src/server/data/store.ts";
import { forget } from "../src/server/memory/forget.ts";

const lite = await PGlite.create();
const db = new Db(lite);
const NOW = new Date("2027-01-06T12:00:00Z");
const run = (script: string) => lite.exec(script);
const start = () => db.transaction(() => upgrade(db, run, NOW));
const count = async (table: string) => (await db.get<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))!.n;

/** A small life, as the version before 2.0 kept it. */
async function older(schema = BEFORE) {
  await run("DROP SCHEMA IF EXISTS old CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await run(schema);
  await run(`
    UPDATE person SET name = 'Léa', language = 'fr';
    INSERT INTO message (person_id, uid, at, session, source, text, state) VALUES (1, 'a', '2027-01-05T20:00:00.000Z', 's', 'person', 'J''ai couru dix kilomètres', 'handled');
    INSERT INTO entry (person_id, type, title, day, text, data, estimated, created_at) VALUES (1, 'course à pied', 'Sortie', '2027-01-05', 'Au parc', '{}', false, '2027-01-05T20:00:00.000Z');
    INSERT INTO message_link VALUES (1, 'entry', 1);
    INSERT INTO measure (person_id, name, subject, unit, description, aliases, daily) VALUES (1, 'distance', 'course à pied', 'km', '', '[]', 'sum');
    INSERT INTO measure_value (measure_id, entry_id, value) VALUES (1, 1, 10.3);
    INSERT INTO photo (person_id, mime, day, caption, entry_id, created_at, bytes) VALUES (1, 'image/jpeg', '2027-01-05', 'Le parc', 1, '2027-01-05T20:00:00.000Z', '\\xffd8');
    INSERT INTO web_session VALUES ('hash', '2027-06-01');
  `);
}

test("an older database starts with its things in their new place, and only once", async () => {
  await older();
  const report = await start();
  assert.deepEqual(report?.left_out, {});
  const run10 = await db.get("SELECT m.name, m.state, f.value FROM moments('2027-01-06') m JOIN figures('2027-01-06') f ON f.moment = m.id");
  assert.deepEqual(run10, { name: "Sortie", state: "done", value: 10.3 });
  assert.deepEqual(await db.get("SELECT moment, length(bytes) AS size, caption FROM photo"), { moment: 1, size: 2, caption: "Le parc" });
  assert.deepEqual([await count("web_session"), await count("message"), (await db.get("SELECT name FROM person"))!.name], [1, 1, "Léa"]);
  assert.equal((await db.all("SELECT id FROM moment WHERE words @@ to_tsquery('simple', 'parc:*')")).length, 1);
  await run(SCHEMA);
  assert.equal(await count("moment"), 1);
  const added = await db.get("INSERT INTO moment (type, start_day, end_day, status) VALUES (1, '2027-01-06', '2027-01-06', 'done') RETURNING id");
  assert.deepEqual(added, { id: 2 });
});

test("what was there before stays whole, apart, and the version before cannot write beside it", async () => {
  await older();
  await start();
  assert.deepEqual([await count("old.entry"), await count("old.measure_value"), await count("old.message_link")], [1, 1, 1]);
  assert.deepEqual(await db.get("SELECT * FROM old.photo_entry"), { id: 1, entry_id: 1 });
  await assert.rejects(run(`BEGIN; ${BEFORE} COMMIT;`));
  await run("ROLLBACK");
  await assert.rejects(run("INSERT INTO entry (type) VALUES ('course')"));
  assert.equal(await db.get("SELECT 1 FROM information_schema.columns WHERE table_name = 'person' AND column_name = 'goals' AND table_schema = 'public'"), undefined);
});

test("the start after erases what was kept aside, and nothing else", async () => {
  await older();
  await start();
  const here = async () => ({
    tables: await db.all("SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1"),
    rules: await db.all("SELECT conname, conrelid::regclass::text AS of FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 2, 1"),
    rows: [await count("moment"), await count("value"), await count("photo"), await count("message"), await count("web_session")],
  });
  const before = await here();
  assert.deepEqual(before.rows, [1, 1, 1, 1, 1]);
  assert.equal(await start(), null);
  assert.equal(await db.get("SELECT 1 FROM information_schema.schemata WHERE schema_name = 'old'"), undefined);
  assert.deepEqual(await here(), before);
  await assert.rejects(run("INSERT INTO entry (type) VALUES ('course')"), "the version before still cannot write beside");
  await run("CREATE SCHEMA old; CREATE TABLE old.theirs (id INTEGER);");
  assert.equal(await start(), null);
  assert.equal(await count("old.theirs"), 0, "a schema of the same name that is not ours stays");
});

test("a figure that does not add up changes nothing, and says what to do", async () => {
  await older();
  const logged = mock.method(console, "error", () => {});
  const broken: Db = Object.assign(Object.create(Object.getPrototypeOf(db)) as Db, db, {
    all: async (sql: string, ...args: never[]) => (/INSERT INTO value /.test(sql) ? [] : Db.prototype.all.call(broken, sql, ...args)),
  });
  await assert.rejects(broken.transaction(() => upgrade(broken, run, NOW)), /changed nothing.*Vercel/);
  assert.match(String(logged.mock.calls[0]!.arguments[0]), /value: 1 to write, 0 written/);
  logged.mock.restore();
  assert.deepEqual([await count("entry"), await count("photo"), await count("measure_value")], [1, 1, 1]);
  assert.equal(await db.get("SELECT 1 FROM information_schema.schemata WHERE schema_name = 'old'"), undefined);
  assert.deepEqual(await db.get("SELECT entry_id FROM photo"), { entry_id: 1 });
  assert.notEqual(await start(), null);
});

test("a database of a very old version is brought up to date on the way", async () => {
  await older();
  await run("ALTER TABLE person DROP COLUMN goals, DROP COLUMN meeting, DROP COLUMN watch_exercises; DROP TABLE trait, event, dish, exercise CASCADE; ALTER TABLE planned DROP COLUMN choices, DROP COLUMN aim;");
  await start();
  assert.deepEqual([await count("moment"), await count("note")], [1, 0]);
});

test("a new database has nothing to bring", async () => {
  await run("DROP SCHEMA IF EXISTS old CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  assert.equal(await start(), null);
});

test("what answers a question keeps answering while another version starts", async () => {
  await run(`DROP SCHEMA IF EXISTS old CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public; ${SCHEMA}`);
  const functions = () => db.all("SELECT oid::int AS id, proname AS name FROM pg_proc WHERE proname IN ('moments', 'figures') ORDER BY 2");
  const before = await functions();
  await run(SCHEMA);
  assert.deepEqual([before.length, await functions()], [2, before]);
});

test("forgetting says that the tables kept aside still hold the words", async () => {
  await older();
  await start();
  const store = new Store(db, () => NOW);
  const { reminder } = (await forget(store, { moments: [1] })) as { reminder: string };
  assert.match(reminder, /kept aside/);
  await run("DROP SCHEMA old CASCADE");
  assert.doesNotMatch(((await forget(store, { labels: [{ kind: "measure", name: "distance" }] })) as { reminder: string }).reminder, /kept aside/);
});
