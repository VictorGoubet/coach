import assert from "node:assert/strict";
import { test } from "node:test";
import { fr } from "../src/languages/fr.ts";
import { more } from "../src/server/coach/context.ts";
import type { Activity, WatchValue } from "../src/server/data/model.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { page } from "../src/server/page/page.ts";
import { stats } from "../src/server/progress/stats.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { FIGURES } from "../src/server/training/names.ts";
import { fakeStore } from "./helpers.ts";

const did = (subject: string, of: string, part: string, sets: number, reps: number, load: number): WatchValue[] => [
  { ...FIGURES.sets, subject, of, part, value: sets },
  { ...FIGURES.reps, subject, of, value: reps },
  { ...FIGURES.load, subject, of, value: load },
];
const gym = (id: string, day: string, values: WatchValue[]): Activity => ({ id, kind: "strength_training", name: "", day, values, text: "gym" });
const legs = () => gym("1", "2026-12-20", [
  ...did("squat", "squat", "muscle_thighs", 4, 32, 120), ...did("seated_cable_row", "row", "muscle_back", 3, 30, 50),
  { ...FIGURES.muscle, subject: "muscle_thighs", value: 4 }, { ...FIGURES.muscle, subject: "muscle_back", value: 3 },
]);
async function setup() {
  const fake = await fakeStore();
  await saveActivities(fake.store, "garmin", [legs()], false);
  const [entry] = await fake.store.entries("2026-12-20", "2026-12-20");
  const of = async (name: string, subject: string) => (await stats(fake.store, { name, subject, agg: "sum" })).value;
  return { ...fake, entry: entry!, of };
}

test("what the watch recognised is said to be a guess, until the person says what it was", async () => {
  const { store, entry, of } = await setup();
  assert.equal((await stats(store, { name: "séries par exercice", subject: "squat", agg: "sum" })).estimated, true);
  await assert.rejects(save(store, { exercises: [{ entry_id: entry.id, was: "squat", is: "machine étrange" }] }), /say in "muscle".*cuisses/);
  await assert.rejects(save(store, { exercises: [{ entry_id: entry.id, was: "vélo" }] }), /There are: squat, rowing assis à la poulie/);
  await save(store, { exercises: [{ entry_id: entry.id, was: "squat", is: "leg curl", muscle: "ischios", sets: 3 }] });
  assert.deepEqual([await of("séries par exercice", "leg curl"), await of("charge max par exercice", "leg curl"), await of("séries par exercice", "squat")], [3, 120, null]);
  assert.deepEqual([await of("séries par muscle", "ischios"), await of("séries par muscle", "cuisses"), await of("séries par muscle", "dos")], [3, null, 3]);
  assert.equal((await stats(store, { name: "séries par exercice", subject: "leg curl", agg: "sum" })).estimated, undefined);

  await saveActivities(store, "garmin", [legs()], true);
  assert.deepEqual([await of("séries par exercice", "squat"), await of("séries par muscle", "cuisses")], [null, null], "the watch does not bring its mistake back");
  await save(store, { entries: [{ type: "musculation", title: "Jambes", day: "2026-12-20", replaces: entry.id }] });
  await saveActivities(store, "garmin", [legs()], true);
  assert.equal(await of("séries par muscle", "ischios"), 3, "nor when the entry is rewritten");
});

test("an exercise can be removed, added, joined with another or confirmed", async () => {
  const { store, entry, of } = await setup();
  await save(store, { exercises: [{ entry_id: entry.id, was: "seated cable row", is: "squat" }] });
  assert.deepEqual([await of("séries par exercice", "squat"), await of("charge max par exercice", "squat"), await of("séries par muscle", "cuisses"), await of("séries par muscle", "dos")], [7, 120, 7, null]);
  await save(store, { exercises: [{ entry_id: entry.id, was: "squat", is: null }, { entry_id: entry.id, is: "tractions lestées", muscle: "dos", sets: 5, reps: 25, load: 15 }] });
  assert.deepEqual([await of("séries par exercice", "squat"), await of("séries par muscle", "dos")], [null, 5]);
  const other = await setup();
  await save(other.store, { exercises: [{ entry_id: other.entry.id }] });
  assert.equal((await stats(other.store, { name: "séries par muscle", subject: "dos", agg: "sum" })).estimated, undefined);
});

test("a correction can go with the filing of the activity", async () => {
  const { store, of } = await fakeStore().then(async (f) => ({ ...f, of: async (name: string, subject: string) => (await stats(f.store, { name, subject, agg: "sum" })).value }));
  await saveActivities(store, "garmin", [legs()], true);
  const [message] = await store.pending();
  await save(store, { messages: [message!.id], entries: [{ type: "musculation", title: "Jambes", day: "2026-12-20" }], exercises: [{ was: "squat", is: "presse à cuisses", muscle: "cuisses" }] });
  assert.deepEqual([await of("séries par exercice", "presse à cuisses"), await of("séries par muscle", "cuisses")], [4, 4]);
});

test("exercises are named in the person's language, known before or not", async () => {
  const { store } = await fakeStore();
  await save(store, { measures: [{ name: "séries par exercice", subject: "seated cable row", unit: "", daily: "sum" }], entries: [{ type: "gym", title: "Old", day: "2026-12-01", measures: [{ name: "séries par exercice", subject: "seated cable row", value: 2 }] }] });
  await saveActivities(store, "garmin", [legs()], false);
  const row = (await store.measures()).filter((m) => m.name === "séries par exercice" && m.subject!.includes("ow"));
  assert.deepEqual(row.map((m) => [m.subject, m.part]), [["rowing assis à la poulie", "muscle_back"]]);
  assert.equal((await stats(store, { name: "séries par exercice", subject: "seated cable row", agg: "sum" })).value, 5);
  const { subjects, compose } = fr.watch;
  assert.equal(compose("incline_barbell_bench_press", "bench_press", subjects), "développé couché à la barre en incliné");
  assert.equal(compose("single_leg_calf_raise", "calf_raise", subjects), "mollets debout sur une jambe");
  assert.equal(compose("diamond_push_up", "push_up", subjects), "pompes (diamond)");
  assert.equal(compose("banana_thing", "row", subjects), "tirage horizontal (banana thing)");
});

test("one exercise the source writes in two ways is counted once", async () => {
  const { store } = await fakeStore();
  const lift = () => gym("1", "2026-12-20", did("tricep_extension", "triceps_extension", "muscle_triceps", 3, 30, 20));
  const measures = ["extension triceps", "tricep extension"].map((subject) => ({ name: "séries par exercice", subject, unit: "", daily: "sum" as const }));
  const values = (sets: number[]) => sets.map((value, i) => ({ name: "séries par exercice", subject: measures[i]!.subject, value }));
  await save(store, { measures, entries: [{ type: "gym", title: "Told twice", day: "2026-12-20", measures: values([3, 3]) }, { type: "gym", title: "Two of them", day: "2026-12-21", measures: values([2, 4]) }] });
  await saveActivities(store, "garmin", [{ ...lift(), day: "2026-12-22" }], false);
  assert.equal((await store.measures()).filter((m) => m.name === "séries par exercice").length, 1);
  assert.equal((await stats(store, { name: "séries par exercice", subject: "extension triceps", agg: "sum" })).value, 3 + 2 + 4 + 3);
});

test("the coach reads each exercise once, not once per figure", async () => {
  const { store } = await setup();
  assert.equal((await more(store)).match(/rowing assis à la poulie, squat/g)?.length, 1);
});

test("planned exercises meet what was done, alternatives included", async () => {
  const { store, entry, ids } = await setup();
  const exercises = [
    { name: "hip thrust", or: ["squat"], sets: 4, reps: [8, 12] as [number, number], load: 110 },
    { name: "rowing", sets: [3, 4] as [number, number] },
    { name: "suspension au doigt", sets: 5, reps: 10, unit: "s", effort: "réglette 20 mm" },
  ];
  const saved = await save(store, { program: { title: "Force", sessions: [{ title: "Jambes", exercises }, { title: "HIIT", optional: true }] }, planned: [{ title: "Jambes", type: "musculation", start: "2026-12-20", silence: "done", exercises }] });
  const planned = ids(saved, "planned")[0]!;
  await save(store, { entries: [{ type: "musculation", title: "Jambes", day: "2026-12-20", replaces: entry.id, planned_id: planned }] });
  const [last] = await store.entries("2026-12-20", "2026-12-20");
  const { compared } = (await show(store, "entry", last!.id)) as { compared: { done: unknown }[] };
  assert.deepEqual(compared.map((c) => c.done), [
    { name: "squat", sets: 4, reps: 8, load: 120, guessed: true }, { name: "rowing assis à la poulie", sets: 3, reps: 10, load: 50, guessed: true }, null,
  ]);
  assert.match(await more(store), /hip thrust or squat: 4 sets of 8-12 reps, 110 kg[\s\S]*5 sets of 10 s, réglette 20 mm[\s\S]*HIIT \(optional\)/);
  await save(store, { planned: [{ id: planned, exercises: null, content: null }] });
  assert.equal((await store.planned("2026-12-20", "2026-12-20"))[0]!.exercises.length, 3, "without its own, those of the program");
  await assert.rejects(save(store, { planned: [{ id: planned, exercises: [{ name: "x", sets: [4, 2] }] }] }), /Invalid request/);
});

test("sets noted one by one by the coach compare as well", async () => {
  const { store } = await fakeStore();
  const measures = [15, 20].map((value, i) => ({ name: "charge", subject: "traction lestée", value, group: i + 1 }));
  const saved = await save(store, {
    measures: [{ name: "charge", subject: "traction lestée", unit: "kg", daily: "max" }],
    planned: [{ title: "Dos", type: "gym", start: "2026-12-24", silence: "done", exercises: [{ name: "Traction lestée", sets: 3 }] }],
  });
  const { entries } = (await save(store, { entries: [{ type: "gym", title: "Dos", planned_id: (saved.planned as number[])[0]!, measures }] })) as { entries: number[] };
  const { compared } = (await show(store, "entry", entries[0]!)) as { compared: { done: object }[] };
  assert.deepEqual(compared[0]!.done, { name: "traction lestée", sets: 2, reps: null, load: 20, guessed: false });
});

test("an optional session never counts without news, and counts once done", async () => {
  const { store, on, ids } = await fakeStore();
  await save(store, { measures: [{ name: "durée", unit: "min", daily: "sum" }] });
  const planned = ids(await save(store, { planned: [{ title: "HIIT", type: "HIIT", start: "2026-12-24", silence: "optional", measures: [{ name: "durée", value: 20 }] }] }), "planned")[0]!;
  on("2026-12-26");
  const total = async () => (await stats(store, { name: "durée", agg: "sum" })).value;
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "unknown");
  assert.deepEqual([await total(), await store.activeDays("2026-12-20", "2026-12-26")], [null, []]);
  assert.equal((await page(store)).week.flatMap((d) => d.planned).length, 1);
  await save(store, { planned: [{ id: planned, said: "confirmed" }] });
  assert.deepEqual([await total(), await store.activeDays("2026-12-20", "2026-12-26")], [20, ["2026-12-24"]]);
});
