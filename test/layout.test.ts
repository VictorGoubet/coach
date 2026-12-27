import assert from "node:assert/strict";
import { test } from "node:test";
import { essential } from "../src/server/coach/context.ts";
import { exportArchive, restoreArchive } from "../src/server/data/archive.ts";
import { Store } from "../src/server/data/store.ts";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { momentPage } from "../src/server/page/moment.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { fakeStore } from "./helpers.ts";

const pace = { title: "pace", divide: "duration", by: "distance", unit: "min/km" };
const shown = async (store: Store, id: number) => (await momentPage(store, id)).told!;
const cards = async (store: Store) => (await store.journal({})).entries.map((e) => e.card.map((f) => [f.name, f.value, f.unit]));

test("one layout serves every activity of its type, past and future", async () => {
  const { store, ids } = await fakeStore();
  const [old] = ids(await save(store, {
    labels: [
      { kind: "measure", name: "distance", unit: "km", daily: "sum" },
      { kind: "activity", name: "running" },
      { kind: "measure", name: "duration", unit: "min", daily: "sum" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "squat" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "bench" },
      { kind: "measure", name: "repetitions", unit: "", daily: "sum" },
    ],
    moments: [{ activity: "Running", title: "Run", day: "2026-12-20", figures: { distance: 10, duration: 55 } }],
  }), "moments");
  await save(store, { labels: [
    { kind: "activity", name: "running", card: { layout: { card: [pace, "Distance"], blocks: [{ type: "figures", measures: [pace, "distance"] }] } } },
  ] });
  const later = await save(store, { moments: [{ activity: "Running", title: "Run", day: "2026-12-23", figures: { distance: 10, duration: 55 } }] });
  assert.equal(later.types_without_layout, undefined);
  assert.deepEqual(await cards(store), [[["pace", 5.5, "min/km"], ["distance", 10, "km"]], [["pace", 5.5, "min/km"], ["distance", 10, "km"]]]);
  const { blocks, others } = await shown(store, old!);
  assert.deepEqual(blocks.map((b) => b.type), ["figures", "text"]);
  assert.deepEqual(others, [{ type: "list", figures: [{ name: "duration", value: 55, unit: "min", low: null, high: null }] }]);
});

test("the coach is asked once per type, with the measures to choose from", async () => {
  const { store } = await fakeStore();
  const first = await save(store, {
    labels: [
      { kind: "measure", name: "distance", unit: "km", daily: "sum" },
      { kind: "activity", name: "running" },
      { kind: "measure", name: "duration", unit: "min", daily: "sum" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "squat" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "bench" },
      { kind: "measure", name: "repetitions", unit: "", daily: "sum" },
    ],
    moments: [
      { activity: "Running", title: "Run", day: "2026-12-20", figures: { distance: 10, duration: 55 } },
      { activity: "Running", title: "Run", day: "2026-12-21", figures: { distance: 10, duration: 55 } },
      { activity: "lifting", title: "Legs", figures: { duration: 60 }, of: { squat: [{ load: 80, repetitions: 8 }, { load: 90, repetitions: 5 }], bench: { load: 60 } } },
      { log: "note", title: "Tired" },
      { log: "tape", title: "Tape", figures: { distance: 0.001 } },
    ],
  });
  assert.deepEqual(first.types_without_layout, ["running", "lifting"]);
  assert.match(await essential(store), /- running \(2\): distance \(km\), duration \(min\)\n- lifting \(1\): charge max par exercice \(kg\), duration \(min\), repetitions/);
  await save(store, { labels: [
    { kind: "activity", name: "running", card: { layout: null } },
    { kind: "activity", name: "Lifting", card: { layout: { blocks: [{ type: "text" }] } } },
  ] });
  assert.doesNotMatch(await essential(store), /learn to show/);
});

test("without a layout, anything stays readable: who each figure is about, set by set", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, {
    labels: [
      { kind: "measure", name: "distance", unit: "km", daily: "sum" },
      { kind: "activity", name: "running" },
      { kind: "measure", name: "duration", unit: "min", daily: "sum" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "squat" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "bench" },
      { kind: "measure", name: "repetitions", unit: "", daily: "sum" },
    ],
    moments: [
      { activity: "lifting", title: "Legs", figures: { duration: 60 }, of: { squat: [{ load: 80, repetitions: 8 }, { load: 90, repetitions: 5 }], bench: { load: 60 } } },
    ],
  }), "moments");
  const [, list, table] = (await shown(store, id!)).blocks;
  assert.ok(list?.type === "list");
  assert.deepEqual(list.figures.map((f) => [f.name, f.value]), [["duration", 60], ["séries par muscle, cuisses", 2]], "each line is a set");
  assert.ok(table?.type === "table");
  assert.deepEqual(table.rows.map((r) => [r.subject, r.group, ...r.cells.map((c) => c?.value ?? null)]), [["squat", 1, 80, 8], ["squat", 2, 90, 5], ["bench", null, 60, null]]);
  assert.deepEqual((await cards(store))[0], [["duration", 60, "min"], ["charge max par exercice", 90, "kg"], ["repetitions", 13, ""]]);
});

test("a layout naming an unknown measure is refused, and follows a measure merged into another", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: [
      { kind: "measure", name: "distance", unit: "km", daily: "sum" },
      { kind: "activity", name: "running" },
      { kind: "measure", name: "duration", unit: "min", daily: "sum" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "squat" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "bench" },
      { kind: "measure", name: "repetitions", unit: "", daily: "sum" },
      { kind: "measure", name: "time", unit: "min", daily: "sum" },
    ],
    moments: [{ activity: "Running", title: "Run", day: "2026-12-23", figures: { distance: 10, duration: 55 } }],
  });
  const blocks = [{ type: "list" as const, measures: ["duration"] }];
  await assert.rejects(save(store, { labels: [{ kind: "activity", name: "running", card: { layout: { card: ["speed"], blocks } } }] }), /Unknown measure: "speed"/);
  await save(store, { labels: [{ kind: "activity", name: "running", card: { layout: { card: ["duration"], blocks } } }] });
  await save(store, { labels: [{ kind: "measure", name: "time", merge: ["duration"] }] });
  assert.deepEqual(await cards(store), [[["time", 55, "min"]]]);
});

test("the layouts are in the copies", async () => {
  const from = await fakeStore();
  await save(from.store, { labels: [
    { kind: "measure", name: "distance", unit: "km", daily: "sum" },
    { kind: "activity", name: "running" },
    { kind: "measure", name: "duration", unit: "min", daily: "sum" },
    { kind: "measure", name: "load", unit: "kg", daily: "max" },
    { kind: "exercise", name: "squat" },
    { kind: "measure", name: "load", unit: "kg", daily: "max" },
    { kind: "exercise", name: "bench" },
    { kind: "measure", name: "repetitions", unit: "", daily: "sum" },
    { kind: "activity", name: "running", card: { layout: { blocks: [{ type: "bars", measure: "distance" }] } } },
    { kind: "activity", name: "note", card: { layout: null } },
  ] });
  const layouts = await from.store.layouts();
  const copy = Buffer.from(await new Response(exportArchive(from.database)).arrayBuffer());
  const to = await fakeStore();
  await restoreArchive(to.database, copy);
  assert.deepEqual(await to.store.layouts(), layouts);
});

test("a layout goes on serving a source's activities when the language changes", async () => {
  const { store } = await fakeStore();
  const values = [{ key: "duration" as const, unit: "min", daily: "sum" as const, value: 50 }];
  await saveActivities(store, "garmin", [{ id: "1", kind: "running", name: "Paris", day: "2026-12-20", values, text: "" }], false);
  const { type, measures: [duration] } = (await store.journal({})).entries[0]!;
  await save(store, { labels: [{ kind: "activity", name: type, card: { layout: { blocks: [{ type: "list", measures: [duration!.name] }] } } }] });
  await save(store, { person: { language: "fr" } });
  await save(store, { person: { language: "en" } });
  assert.deepEqual((await store.typesToLearn()).map((x) => x.type), []);
  await save(store, { person: { language: "fr" } });
  assert.deepEqual((await store.typesToLearn()).map((x) => x.type), []);
});

test("erasing a measure or the last activity of a type erases it from the layouts too", async () => {
  const { store, ids } = await fakeStore();
  const entries = ids(await save(store, {
    labels: [
      { kind: "measure", name: "distance", unit: "km", daily: "sum" },
      { kind: "activity", name: "running" },
      { kind: "measure", name: "duration", unit: "min", daily: "sum" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "squat" },
      { kind: "measure", name: "load", unit: "kg", daily: "max" },
      { kind: "exercise", name: "bench" },
      { kind: "measure", name: "repetitions", unit: "", daily: "sum" },
    ],
    moments: [
      { activity: "Running", title: "Run", day: "2026-12-20", figures: { distance: 10, duration: 55 } },
      { activity: "Running", title: "Run", day: "2026-12-21", figures: { distance: 10, duration: 55 } },
      { activity: "lifting", title: "Legs", figures: { duration: 60 }, of: { squat: [{ load: 80, repetitions: 8 }, { load: 90, repetitions: 5 }], bench: { load: 60 } } },
    ],
  }), "moments");
  await save(store, { labels: [
    {
      kind: "activity",
      name: "running",
      card: { layout: { card: [pace, "distance"], blocks: [{ type: "bars", title: "My duration", measure: "duration" }, { type: "list", measures: [pace, "distance"] }] } },
    },
    { kind: "activity", name: "lifting", card: { layout: { card: ["duration"], blocks: [{ type: "table", measures: ["duration"] }, { type: "text" }] } } },
    { kind: "activity", name: "note", card: { layout: null } },
  ] });
  await forget(store, { labels: [{ kind: "measure", name: "duration" }] });
  assert.deepEqual([...(await store.layouts())], [["note", null], ["running", { card: ["distance"], blocks: [{ type: "list", measures: ["distance"] }] }]]);
  await forget(store, { moments: [entries[0]!] });
  assert.ok((await store.layouts()).has("running"));
  await forget(store, { moments: [entries[2]!] });
  assert.ok(!(await store.layouts()).has("lifting"), "its name goes with the last of them");
});
