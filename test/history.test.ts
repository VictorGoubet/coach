import assert from "node:assert/strict";
import { test } from "node:test";
import { type Thing, type Write, add, begin, close, erase, log, set, undo, whole } from "../src/server/memory/history.ts";
import type { Store } from "../src/server/data/store.ts";
import { fakeStore } from "./helpers.ts";

const DAY = "2026-12-24";

async function setUp() {
  const t = await fakeStore();
  const { store } = t;
  const label = (kind: string, name: string, more = "") =>
    store.insert(`INSERT INTO label (kind, name, key, unit, daily) VALUES (?, ?, ?, ${more || "NULL, NULL"})`, kind, name, name);
  const names = { run: await label("activity", "running"), distance: await label("measure", "distance", "'km', 'sum'"), topic: await label("topic", "health"), blue: await label("feeling", "blue") };
  const save = (work: (w: Write) => Promise<void>, author: Write["author"] = "coach") =>
    store.write(async () => {
      const w = await begin(store, author);
      await work(w);
      await close(w, {});
      return w.id;
    });
  const session = async (w: Write, title: string, km: number) => {
    const id = await add(w, "moment", { type: names.run, title, start_day: DAY, end_day: DAY, status: "done" });
    await store.db.all("INSERT INTO value (measure, moment, value, trust) VALUES (?, ?, ?, 'told')", names.distance, id, km);
    await store.db.all("INSERT INTO tag (label, moment) VALUES (?, ?)", names.blue, id);
    return id;
  };
  let first = 0;
  const start = await save(async (w) => void (first = await session(w, "Along the river", 8)));
  const as = async (kind: Thing, id: number) => JSON.stringify((await whole(store.db, kind, id)) ?? null);
  return { ...t, names, save, session, first, start, as };
}
const found = async (store: Store, query: string) => (await store.search({ query })).map((h) => h.id);

test("undoing what was just made takes it away, with its figures", async () => {
  const { store, first, start } = await setUp();
  await store.write(() => undo(store, start));
  for (const table of ["moment", "value", "tag"]) assert.equal((await store.db.all(`SELECT 1 FROM ${table}`)).length, 0, table);
  assert.deepEqual(await found(store, "river"), []);
  await assert.rejects(store.write(() => undo(store, start)), /already undone/);
  assert.equal(first > 0, true);
});

test("undoing a change puts back every figure, label and word", async () => {
  const { store, save, first, as } = await setUp();
  const before = await as("moment", first);
  const id = await save(async (w) => {
    await set(w, "moment", first, { title: "Through the woods", text: "Mud everywhere" });
    await store.db.all("UPDATE value SET value = 12 WHERE moment = ?", first);
    await store.db.all("DELETE FROM tag WHERE moment = ?", first);
  });
  assert.deepEqual([await found(store, "mud"), await found(store, "river")], [[first], []]);
  await store.write(() => undo(store, id));
  assert.equal(await as("moment", first), before);
  assert.deepEqual([await found(store, "mud"), await found(store, "river")], [[], [first]]);
});

test("what was erased comes back under its number", async () => {
  const { store, save, first, names, as } = await setUp();
  let note = 0;
  await save(async (w) => void (note = await add(w, "note", { topic: names.topic, title: "Allergy", key: "allergy", text: "peanuts" })));
  const before = [await as("moment", first), await as("note", note)];
  const id = await save(async (w) => {
    await erase(w, "moment", first);
    await erase(w, "note", note);
  });
  assert.deepEqual([await as("moment", first), await as("note", note)], ["null", "null"]);
  await store.write(() => undo(store, id));
  assert.deepEqual([await as("moment", first), await as("note", note)], before);
});

test("two moments made one are two again, each with its own", async () => {
  const { store, save, session, first, as } = await setUp();
  let other = 0;
  await save(async (w) => {
    other = await session(w, "From the watch", 8.2);
    await store.db.all("INSERT INTO seen (uid, moment) VALUES ('watch-activity-1', ?)", other);
    await store.db.all("UPDATE value SET source = 'watch-activity-1', trust = 'measured' WHERE moment = ?", other);
  }, "source");
  const before = [await as("moment", first), await as("moment", other)];
  const id = await save(async (w) => {
    await log(w, "moment", first);
    await log(w, "moment", other);
    for (const table of ["value", "seen"]) await store.db.all(`UPDATE ${table} SET moment = ? WHERE moment = ?`, first, other);
    await erase(w, "moment", other);
  });
  assert.equal((await store.db.all("SELECT 1 FROM value WHERE moment = ?", first)).length, 2);
  await store.write(() => undo(store, id));
  assert.deepEqual([await as("moment", first), await as("moment", other)], before);
});

test("what changed again since stays as it is, and what was undone no longer counts as touched", async () => {
  const { store, save, first } = await setUp();
  const one = await save((w) => set(w, "moment", first, { text: "one" }));
  const two = await save((w) => set(w, "moment", first, { text: "two" }));
  await assert.rejects(store.write(() => undo(store, one)), /changed again since/);
  await store.write(() => undo(store, two));
  await store.write(() => undo(store, one));
  assert.equal((await store.db.get<{ text: string }>("SELECT text FROM moment WHERE id = ?", first))!.text, "");
});

test("its messages wait again, unless another write came from them too", async () => {
  const { store, say, save, first } = await setUp();
  const [alone, shared] = [await say("an hour of mud"), await say("and a note")];
  const answer = (w: Write, ids: number[]) => store.db.all(`UPDATE message SET state = 'handled', saves = saves || ?::int WHERE id IN (${ids.join(", ")})`, w.id);
  const id = await save(async (w) => {
    await set(w, "moment", first, { text: "mud" });
    await answer(w, [alone, shared]);
  });
  await save((w) => answer(w, [shared]).then(() => {}));
  assert.deepEqual((await store.linkedMessages("moment", first)).map((m) => m.id), [alone, shared]);
  await store.write(() => undo(store, id));
  assert.deepEqual((await store.pending()).map((m) => m.id), [alone]);
});
