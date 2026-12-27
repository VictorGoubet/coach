import assert from "node:assert/strict";
import { test } from "node:test";
import { save } from "../src/server/memory/save.ts";
import { stats } from "../src/server/progress/stats.ts";
import { addDays } from "../src/server/time.ts";
import { fakeStore } from "./helpers.ts";

const run = (day: string) => ({ activity: "run", title: "Run", day, status: "planned" as const, planned: { distance: 10 } });

async function runner() {
  const fake = await fakeStore();
  const saved = await save(fake.store, {
    labels: [{ kind: "measure", name: "distance", unit: "km", daily: "sum" }],
    moments: [run("2026-12-14"), run("2026-12-16"), run("2026-12-18")],
  });
  return { ...fake, planned: fake.ids(saved, "moments") };
}
const week = { measure: "distance", from: "2026-12-14", to: "2026-12-20" };

test("a silent week counts its planned volume, shown as assumed", async () => {
  const { store } = await runner();
  const s = await stats(store, week);
  assert.deepEqual([s.value, s.assumed, s.days, s.days_assumed], [30, 30, 3, 3]);
});

test("told, missed and vaguely told sessions each count for what they are", async () => {
  const { store, planned } = await runner();
  await save(store, {
    moments: [
      { id: planned[0]!, figures: { distance: 12 } },
      { id: planned[2]!, status: "done", day: "2026-12-19", text: "Heavy legs" },
      { id: planned[1]!, status: "missed" },
    ],
  });
  const s = await stats(store, { ...week, by: "day" });
  assert.deepEqual([s.value, s.assumed], [22, 10]);
  assert.deepEqual(s.buckets.map((b) => [b.start, b.value]), [["2026-12-14", 12], ["2026-12-19", 10]]);
});

test("a session confirmed as planned is not assumed", async () => {
  const { store, planned } = await runner();
  await save(store, { moments: [{ id: planned[0]!, status: "done" }] });
  assert.equal((await stats(store, week)).assumed, 20);
});

test("a session open for the week counts as soon as it is confirmed", async () => {
  const { store, ids } = await runner();
  const [id] = ids(await save(store, { moments: [{ activity: "run", title: "Run", start: "2026-12-21", end: "2026-12-27", status: "planned", planned: { distance: 10 } }] }), "moments");
  await save(store, { moments: [{ id: id!, status: "done" }] });
  const s = await stats(store, { measure: "distance", from: "2026-12-21" });
  assert.deepEqual([s.value, s.assumed], [10, 0]);
});

test("future sessions never count", async () => {
  const { store } = await runner();
  await save(store, { moments: [run("2026-12-24"), run("2026-12-30")] });
  assert.equal((await stats(store, { measure: "distance", to: "2026-12-31" })).value, 30);
});

test("only complete days enter the food average", async () => {
  const { store } = await fakeStore();
  const meal = (day: string, energy: number | [number, number]) => ({ meal: "meal", title: "Meal", day, figures: { energy } });
  await save(store, {
    labels: [{ kind: "measure", name: "energy", unit: "kcal", daily: "sum", area: "food" }],
    moments: [
      { ...meal("2026-12-20", [800, 1000]), whole_day: true },
      meal("2026-12-20", [1100, 1500]),
      { ...meal("2026-12-21", 350), whole_day: false },
      { ...meal("2026-12-23", 2400), whole_day: true },
    ],
  });
  const s = await stats(store, { measure: "energy", agg: "mean", from: "2026-12-18", to: "2026-12-24" });
  assert.deepEqual([s.value, s.low, s.high], [2300, 2150, 2450]);
  assert.deepEqual([s.days, s.days_incomplete, s.days_unknown], [2, 1, 4]);
  // A sum keeps the lonely breakfast, but says that a day is only partly told.
  const sum = await stats(store, { measure: "energy", agg: "sum", from: "2026-12-18", to: "2026-12-24" });
  assert.deepEqual([sum.value, sum.days_incomplete, sum.incomplete_counted], [4950, 1, true]);
});

test("weight is averaged per day and its trend is per week", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: [{ kind: "measure", name: "weight", unit: "kg", daily: "mean" }],
    moments: Array.from({ length: 15 }, (_, i) => ({ log: "measurement", title: "Weigh-in", day: addDays("2026-12-01", i), figures: { weight: 80 - i / 7 } })),
  });
  const s = await stats(store, { measure: "weight", agg: "last", from: "2026-12-01", by: "week" });
  assert.equal(s.trend_per_week, -1);
  assert.equal(s.value, 78);
  assert.equal(s.buckets.length, 3);
});

test("no data gives no figure instead of zero", async () => {
  const { store } = await fakeStore();
  await save(store, { labels: [{ kind: "measure", name: "weight", unit: "kg", daily: "mean" }] });
  assert.deepEqual([(await stats(store, { measure: "weight" })).value, (await stats(store, { measure: "weight" })).trend_per_week], [null, null]);
});

test("a guess says that it is one, and a measured figure after it does not", async () => {
  const { store } = await fakeStore();
  const weigh = (day: string, weight: number | [number, number]) => ({ log: "weight", title: "Weight", day, figures: { weight } });
  await save(store, { labels: [{ kind: "measure", name: "weight", unit: "kg", daily: "mean" }], moments: [weigh("2026-12-20", [81, 85])] });
  assert.equal((await stats(store, { measure: "weight", agg: "last" })).estimated, true);
  await save(store, { moments: [weigh("2026-12-21", 81)] });
  assert.equal((await stats(store, { measure: "weight", agg: "last" })).estimated, undefined);
});
