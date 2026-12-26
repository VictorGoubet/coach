import assert from "node:assert/strict";
import { test } from "node:test";
import { essential } from "../src/server/coach/context.ts";
import { forget } from "../src/server/memory/forget.ts";
import { morningOf } from "../src/server/memory/morning.ts";
import { save } from "../src/server/memory/save.ts";
import { page } from "../src/server/page/page.ts";
import { fakeStore } from "./helpers.ts";

const TODAY = "2026-12-24";
const NOT_YET = /TODAY NOT REVIEWED YET/;
const exercises = [{ name: "squat", sets: 4, reps: 6, load: 80 }];

async function withProgram() {
  const t = await fakeStore();
  await save(t.store, {
    person: { name: "Alex" }, measures: [{ name: "durée", unit: "min", daily: "sum" }],
    program: { title: "P", sessions: [{ title: "Force", type: "musculation", days: [4], exercises }, { title: "Footing", type: "course à pied", days: [5] }] },
  });
  return t;
}
const today = async (store: Parameters<typeof page>[0]) => (await page(store)).week.find((d) => d.day === TODAY)!.planned.map((p) => [p.title, p.state, p.id === null, p.exercises.map((e) => "load" in e && e.load)]);

test("the day is reviewed once, changes that day alone, and can be put back", async () => {
  const t = await withProgram();
  const { store } = t;
  const planned = t.ids(await save(store, { planned: [{ title: "Marche", type: "marche", start: TODAY, silence: "done", content: "Tranquille", measures: [{ name: "durée", value: 40 }] }] }), "planned")[0]!;
  const before = await today(store);
  assert.match(await essential(store), NOT_YET);
  const review = { morning: { text: "Plus léger.", idea: "Une séance de moins." }, planned: [
    { id: planned, content: "", said: "cancelled" as const, why: "Repos", measures: [{ name: "durée", value: 10 }] },
    { title: "Force", type: "musculation", start: TODAY, silence: "done" as const, exercises: [{ ...exercises[0]!, load: 60 }], why: "Fatigue" },
  ] };
  await save(store, review);
  assert.ok((await save(store, review)).already_saved, "an answer that was lost");
  await assert.rejects(save(store, { morning: { text: "Encore." } }), /already done/);
  const context = await essential(store);
  assert.doesNotMatch(context, NOT_YET);
  assert.match(context, /Une séance de moins/);
  assert.deepEqual((await morningOf(store)), { text: "Plus léger.", idea: "Une séance de moins.", undone: false, can_undo: true });
  assert.notDeepEqual(await today(store), before);

  await save(store, { morning: { undo: true } }, "person");
  assert.deepEqual(await today(store), before);
  assert.deepEqual((await store.plannedById([planned]))[0]!.measures.map((m) => m.value), [40]);
  assert.match(await essential(store), /They put back/);
  await assert.rejects(save(store, { morning: { undo: true } }), /cannot be put back/);
  t.on("2026-12-25");
  assert.match(await essential(store), NOT_YET);
});

test("the review never touches the program, nor undoes what moved since", async () => {
  const { store } = await withProgram();
  const change = { session: "Force", was: "squat", is: { load: 90 } };
  await assert.rejects(save(store, { morning: { text: "Plus lourd." }, adjust: [change] }), /never the program/);
  assert.equal(await morningOf(store), null, "nothing is kept of a refused review");
  const saved = await save(store, { morning: { text: "Plus court." }, planned: [{ title: "Force", type: "musculation", start: TODAY, silence: "done", duration: "20 min" }] });
  const id = (saved.planned as number[])[0]!;
  await save(store, { planned: [{ id, said: "confirmed" }] }, "person");
  assert.equal((await morningOf(store))!.can_undo, false);
  await forget(store, { planned: [id] });
  assert.equal(await morningOf(store), null, "its words are erased with the rest");
});
