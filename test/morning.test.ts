import assert from "node:assert/strict";
import { test } from "node:test";
import { essential } from "../src/server/coach/context.ts";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { morningOf } from "../src/server/memory/morning.ts";
import { page } from "../src/server/page/page.ts";
import { fakeStore } from "./helpers.ts";

const TODAY = "2026-12-24";
const NOT_YET = /TODAY NOT REVIEWED YET/;
const exercises = [{ name: "squat", sets: 4, reps: 6, load: 80 }];

async function withProgram() {
  const t = await fakeStore();
  await save(t.store, {
    person: { name: "Alex" },
    labels: [{ kind: "measure", name: "durée", unit: "min", daily: "sum" }],
    notes: [{ topic: "program", title: "P", text: "" }],
    routines: [{ title: "Force", activity: "musculation", days: [4], steps: exercises }, { title: "Footing", activity: "course à pied", days: [5] }],
  });
  return t;
}
const today = async (store: Parameters<typeof page>[0]) => (await page(store)).week.find((d) => d.day === TODAY)!.planned.map((p) => [p.title, p.state, p.id === null, p.exercises.map((e) => "load" in e && e.load)]);

test("the day is reviewed once, changes that day alone, and can be put back", async () => {
  const t = await withProgram();
  const { store } = t;
  const planned = t.ids(await save(store, { moments: [
    { activity: "marche", title: "Marche", day: TODAY, status: "planned", how: "Tranquille", planned: { durée: 40 }, routine: null },
  ] }), "moments")[0]!;
  const before = await today(store);
  assert.match(await essential(store), NOT_YET);
  const review = {
    moments: [
      { id: planned, how: null, status: "cancelled" as const, why: "Repos", planned: { durée: 10 } },
      { routine: "Force", day: TODAY, status: "planned" as const, steps: [{ ...exercises[0]!, load: 60 }], why: "Fatigue" },
    ],
    notes: [{ topic: "morning", text: "Plus léger." }, { topic: "idea", text: "Une séance de moins." }],
  };
  await save(store, review);
  assert.ok((await save(store, review)).already_saved, "an answer that was lost");
  await assert.rejects(save(store, { notes: [{ topic: "morning", text: "Encore." }] }), /already done/);
  const context = await essential(store);
  assert.doesNotMatch(context, NOT_YET);
  assert.match(context, /Une séance de moins/);
  assert.match(context, /review of this morning is on their page: "Plus léger\."/);
  assert.deepEqual((await morningOf(store)), { text: "Plus léger.", idea: "Une séance de moins.", save: (await morningOf(store))!.save, undone: false, can_undo: true });
  assert.notDeepEqual(await today(store), before);
  const undo = (await morningOf(store))!.save!;

  await save(store, { undo }, "person");
  assert.deepEqual(await today(store), before);
  assert.deepEqual((await store.plannedById([planned]))[0]!.measures.map((m) => m.value), [40]);
  assert.match(await essential(store), /They put back/);
  await assert.rejects(save(store, { undo }), /already undone/);
  t.on("2026-12-25");
  assert.match(await essential(store), NOT_YET);
});

test("the review never touches the program, nor undoes what moved since", async () => {
  const { store } = await withProgram();
  await assert.rejects(save(store, { notes: [{ topic: "morning", text: "Plus lourd." }], routines: [{ title: "Force", steps: { squat: { load: 90 } } }] }), /never the program/);
  assert.equal(await morningOf(store), null, "nothing is kept of a refused review");
  const saved = await save(store, {
    moments: [{ activity: "musculation", title: "Force", day: TODAY, status: "planned", planned: { duration: 20 }, routine: "Force" }],
    notes: [{ topic: "morning", text: "Plus court." }],
  });
  const id = (saved.moments as number[])[0]!;
  await save(store, { moments: [{ id, status: "done" }] }, "person");
  assert.equal((await morningOf(store))!.can_undo, false);
  await forget(store, { moments: [id] });
  assert.equal(await morningOf(store), null, "its words are erased with the rest");
});
