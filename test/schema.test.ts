import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { SCHEMA } from "../src/server/data/schema.ts";

const TODAY = "2027-01-06";
const lite = await PGlite.create();
await lite.exec(SCHEMA);
const all = async <T = Record<string, unknown>>(sql: string, ...args: unknown[]) => (await lite.query(sql, args)).rows as T[];
const insert = async (table: string, row: Record<string, unknown>) => {
  const keys = Object.keys(row);
  return (await all<{ id: number }>(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`, ...Object.values(row)))[0]!.id;
};
const label = (kind: string, name: string, more: Record<string, unknown> = {}) => insert("label", { kind, name, key: name, ...more });

const run = await label("activity", "run");
const rest = await label("activity", "rest", { code: "rest" });
const meal = await label("meal", "dinner");
const trip = await label("event", "trip");
const photo = await label("log", "photo");
const distance = await label("measure", "distance", { unit: "km", daily: "sum", code: "distance" });
const load = await label("measure", "load", { unit: "kg", daily: "max" });
const squat = await label("exercise", "squat");

const moment = (row: Record<string, unknown>) => insert("moment", { type: run, start_day: "2027-01-05", end_day: "2027-01-05", status: "planned", ...row });
const stateOf = async (id: number) => (await all<{ state: string }>("SELECT state FROM moments($1) WHERE id = $2", TODAY, id))[0]!.state;
const figuresOf = (id: number) => all<{ value: number; day: string; trust: string }>("SELECT value, day, trust FROM figures($1) WHERE moment = $2 ORDER BY id", TODAY, id);

test("a planned day that is over says what it became by itself", async () => {
  assert.equal(await stateOf(await moment({})), "assumed");
  assert.equal(await stateOf(await moment({ type: meal })), "unknown");
  assert.equal(await stateOf(await moment({ type: photo })), "unknown");
  assert.equal(await stateOf(await moment({ type: rest })), "unknown");
  assert.equal(await stateOf(await moment({ optional: true })), "unknown");
  assert.equal(await stateOf(await moment({ end_day: TODAY })), "planned");
  assert.equal(await stateOf(await moment({ status: "missed" })), "missed");
});

test("what depends on how they are stays open until someone chooses", async () => {
  const head = await moment({});
  const [swim, nothing] = [await moment({ one_of: head, condition: "it feels fine" }), await moment({ one_of: head, type: rest })];
  assert.equal(await stateOf(head), "open");
  assert.equal(await stateOf(swim), "option");
  await all("UPDATE moment SET status = 'done' WHERE id = $1", swim);
  await all("UPDATE moment SET status = 'cancelled' WHERE id = $1", nothing);
  assert.equal(await stateOf(head), "assumed");
});

test("an event that began is there, and a pause takes away what it covers whole", async () => {
  const [covered, longer] = [await moment({ start_day: "2026-12-10", end_day: "2026-12-10" }), await moment({ start_day: "2026-12-10", end_day: "2026-12-16" })];
  const away = await moment({ type: trip, title: "Away", start_day: "2026-12-08", end_day: "2026-12-14", effect: "pause" });
  assert.equal(await stateOf(away), "done");
  assert.equal(await stateOf(covered), "paused");
  assert.equal(await stateOf(longer), "assumed");
  assert.equal(await stateOf(await moment({ type: trip, title: "Later", start_day: "2027-02-01", end_day: "2027-02-03" })), "planned");
  assert.equal(await stateOf(await moment({ type: trip, title: "Endless", start_day: "2026-12-20", end_day: null })), "done");
  await all("DELETE FROM moment WHERE id = $1", away);
});

test("a true figure wins over the planned one, and the session of the program speaks last", async () => {
  const routine = await insert("routine", { type: run, title: "Easy run", from_day: "2026-12-01" });
  await insert("value", { measure: distance, routine, value: 8, trust: "planned" });
  const [as_is, planned, told, other] = [await moment({ routine }), await moment({ routine }), await moment({ routine }), await moment({ routine, title: "A walk" })];
  await insert("value", { measure: distance, moment: planned, value: 6, trust: "planned" });
  await insert("value", { measure: distance, moment: told, value: 6, trust: "planned" });
  await insert("value", { measure: distance, moment: told, value: 7, trust: "told" });
  const values = async (id: number) => (await figuresOf(id)).map((f) => f.value);
  assert.deepEqual(await values(as_is), [8]);
  assert.deepEqual(await values(planned), [6]);
  assert.deepEqual(await values(told), [7]);
  assert.deepEqual(await values(other), [], "it is something else");
  await all("UPDATE value SET day = '2027-01-06' WHERE routine = $1", routine);
  assert.deepEqual(await values(as_is), [], "a volume added to the program says nothing of the days before");
});

test("a figure counts once, on the day it was done", async () => {
  const id = await moment({ start_day: "2026-12-28", end_day: "2027-01-03", done_on: "2027-01-04", status: "done" });
  await insert("value", { measure: distance, moment: id, value: 9, trust: "told" });
  assert.deepEqual((await figuresOf(id)).map((f) => f.day), ["2027-01-04"]);
  const open = await moment({ start_day: "2027-01-04", end_day: "2027-01-10", status: "done" });
  await insert("value", { measure: distance, moment: open, value: 9, trust: "planned" });
  assert.deepEqual((await figuresOf(open)).map((f) => f.day), [TODAY], "done, and nobody said when");
  const pain = await moment({ type: trip, title: "Knee", start_day: "2027-01-02", end_day: null });
  await insert("value", { measure: distance, moment: pain, value: 6, day: "2027-01-03", trust: "told" });
  assert.deepEqual((await figuresOf(pain)).map((f) => f.day), ["2027-01-03"]);
});

test("what a watch believes it saw, or gives when it is only worn for sport, counts for who trusts it", async () => {
  const id = await moment({ status: "done" });
  await insert("value", { measure: load, of: squat, moment: id, value: 60, trust: "guessed" });
  const steps = await label("measure", "steps", { unit: "", daily: "sum", code: "steps" });
  await all("INSERT INTO seen (uid) VALUES ('day-1')");
  await insert("value", { measure: steps, day: "2027-01-05", value: 9000, trust: "measured", source: "day-1" });
  await insert("value", { measure: steps, day: "2027-01-04", value: 8000, trust: "told" });
  const walked = async () => (await all<{ value: number }>("SELECT value FROM figures($1) WHERE measure = $2 ORDER BY day", TODAY, steps)).map((r) => r.value);
  assert.equal((await figuresOf(id)).length, 1);
  assert.deepEqual(await walked(), [8000, 9000]);
  await all("UPDATE person SET watch_exercises = false, watch = 'sport'");
  assert.equal((await figuresOf(id)).length, 0);
  assert.deepEqual(await walked(), [8000]);
  await all("UPDATE person SET watch_exercises = true, watch = 'always'");
});

test("the database refuses what makes no sense", async () => {
  const refused = async (work: Promise<unknown>) => assert.rejects(work, /constraint/);
  await refused(label("measure", "speed"));
  await refused(label("activity", "run"));
  await refused(all("INSERT INTO label_in VALUES ($1, $1, true)", run));
  await refused(insert("value", { measure: distance, value: 1, trust: "told" }));
  await refused(moment({ end_day: "2027-01-01" }));
  await moment({ slot: "1/2027-01-04/0" });
  await refused(moment({ slot: "1/2027-01-04/0" }));
});

test("run again, the schema changes nothing", async () => {
  const count = async () => (await all<{ n: number }>("SELECT count(*)::int AS n FROM moment"))[0]!.n;
  const before = await count();
  await lite.exec(SCHEMA);
  assert.equal(await count(), before);
  assert.equal((await all("SELECT 1 FROM person")).length, 1);
});
