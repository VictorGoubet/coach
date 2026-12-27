import assert from "node:assert/strict";
import { test } from "node:test";
import { essential } from "../src/server/coach/context.ts";
import { exportArchive, restoreArchive } from "../src/server/data/archive.ts";
import type { SaveInput } from "../src/server/data/schemas.ts";
import { Store } from "../src/server/data/store.ts";
import { forget } from "./before.ts";
import { save } from "./before.ts";
import { show } from "../src/server/memory/show.ts";
import type { Drawn } from "../src/server/page/layout.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { fakeStore } from "./helpers.ts";

const pace = { title: "pace", divide: "duration", by: "distance", unit: "min/km" };
const measures: SaveInput["measures"] = [
  { name: "distance", subject: "running", unit: "km", daily: "sum" },
  { name: "duration", unit: "min", daily: "sum" },
  { name: "load", subject: "squat", unit: "kg", daily: "max" },
  { name: "load", subject: "bench", unit: "kg", daily: "max" },
  { name: "repetitions", subject: "squat", unit: "", daily: "sum" },
];
const run = (day: string) => ({ type: "Running", title: "Run", day, measures: [{ name: "distance", subject: "running", value: 10 }, { name: "duration", value: 55 }] });
const lifting = {
  type: "lifting", title: "Legs",
  measures: [
    { name: "duration", value: 60 },
    { name: "load", subject: "squat", value: 80, group: 1 }, { name: "repetitions", subject: "squat", value: 8, group: 1 },
    { name: "load", subject: "squat", value: 90, group: 2 }, { name: "repetitions", subject: "squat", value: 5, group: 2 },
    { name: "load", subject: "bench", value: 60 },
  ],
};
const shown = async (store: Store, id: number) => (await show(store, "entry", id)) as unknown as Drawn;
const cards = async (store: Store) => (await store.journal({})).entries.map((e) => e.card.map((f) => [f.name, f.value, f.unit]));

test("one layout serves every activity of its type, past and future", async () => {
  const { store, ids } = await fakeStore();
  const [old] = ids(await save(store, { measures, entries: [run("2026-12-20")] }), "entries");
  await save(store, { layouts: [{ type: "running", spec: { card: [pace, "Distance"], blocks: [{ type: "figures", measures: [pace, "distance"] }] } }] });
  const later = await save(store, { entries: [run("2026-12-23")] });
  assert.equal(later.types_without_layout, undefined);
  assert.deepEqual(await cards(store), [[["pace", 5.5, "min/km"], ["distance", 10, "km"]], [["pace", 5.5, "min/km"], ["distance", 10, "km"]]]);
  const { blocks, others } = await shown(store, old!);
  assert.deepEqual(blocks.map((b) => b.type), ["figures", "text"]);
  assert.deepEqual(others, [{ type: "list", figures: [{ name: "duration", value: 55, unit: "min", low: null, high: null }] }]);
});

test("the coach is asked once per type, with the measures to choose from", async () => {
  const { store } = await fakeStore();
  const first = await save(store, { measures, entries: [run("2026-12-20"), run("2026-12-21"), lifting, { type: "note", title: "Tired" }] });
  assert.deepEqual(first.types_without_layout, ["running", "lifting"]);
  assert.match(await essential(store), /- running \(2\): distance \(km\), duration \(min\)\n- lifting \(1\): charge max par exercice \(kg\), duration \(min\), repetitions/);
  await save(store, { layouts: [{ type: "running", spec: null }, { type: "Lifting", spec: { blocks: [{ type: "text" }] } }] });
  assert.doesNotMatch(await essential(store), /learn to show/);
});

test("without a layout, anything stays readable: who each figure is about, set by set", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { measures, entries: [lifting] }), "entries");
  const [, list, table] = (await shown(store, id!)).blocks;
  assert.deepEqual(list, { type: "list", figures: [{ name: "duration", value: 60, unit: "min", low: null, high: null }] });
  assert.ok(table?.type === "table");
  assert.deepEqual(table.rows.map((r) => [r.subject, r.group, ...r.cells.map((c) => c?.value ?? null)]), [["squat", 1, 80, 8], ["squat", 2, 90, 5], ["bench", null, 60, null]]);
  assert.deepEqual((await cards(store))[0], [["duration", 60, "min"], ["charge max par exercice", 90, "kg"], ["repetitions", 13, ""]]);
});

test("a layout naming an unknown measure is refused, and follows a measure merged into another", async () => {
  const { store } = await fakeStore();
  await save(store, { measures: [...measures!, { name: "time", unit: "min", daily: "sum" }], entries: [run("2026-12-23")] });
  const blocks = [{ type: "list" as const, measures: ["duration"] }];
  await assert.rejects(save(store, { layouts: [{ type: "running", spec: { card: ["speed"], blocks } }] }), /no measure is called "speed"/);
  await save(store, { layouts: [{ type: "running", spec: { card: ["duration"], blocks } }] });
  const id = async (name: string) => (await store.measures()).find((m) => m.name === name)!.id;
  await save(store, { merge_measures: [{ from: await id("duration"), into: await id("time") }] });
  assert.deepEqual(await cards(store), [[["time", 55, "min"]]]);
});

test("the layouts are in the copies", async () => {
  const from = await fakeStore();
  await save(from.store, { measures, layouts: [{ type: "running", spec: { blocks: [{ type: "bars", measure: "distance" }] } }, { type: "note", spec: null }] });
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
  await save(store, { layouts: [{ type, spec: { blocks: [{ type: "list", measures: [duration!.name] }] } }] });
  await save(store, { person: { language: "fr" } });
  await save(store, { person: { language: "en" } });
  assert.deepEqual((await store.typesToLearn()).map((x) => x.type), []);
  await save(store, { person: { language: "fr" } });
  assert.deepEqual((await store.typesToLearn()).map((x) => x.type), []);
});

test("erasing a measure or the last activity of a type erases it from the layouts too", async () => {
  const { store, ids } = await fakeStore();
  const entries = ids(await save(store, { measures, entries: [run("2026-12-20"), run("2026-12-21"), lifting] }), "entries");
  await save(store, { layouts: [
    { type: "running", spec: { card: [pace, "distance"], blocks: [{ type: "bars", title: "My duration", measure: "duration" }, { type: "list", measures: [pace, "distance"] }] } },
    { type: "lifting", spec: { card: ["duration"], blocks: [{ type: "table", measures: ["duration"] }, { type: "text" }] } },
    { type: "note", spec: null },
  ] });
  await forget(store, { measures: [(await store.measures()).find((m) => m.name === "duration")!.id] });
  assert.deepEqual([...(await store.layouts())], [["note", null], ["running", { card: ["distance"], blocks: [{ type: "list", measures: ["distance"] }] }]]);
  await forget(store, { entries: [entries[0]!] });
  assert.ok((await store.layouts()).has("running"));
  await forget(store, { entries: [entries[2]!] });
  assert.ok(!(await store.layouts()).has("lifting"), "its name goes with the last of them");
});
