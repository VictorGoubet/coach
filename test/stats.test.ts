import assert from "node:assert/strict";
import { test } from "node:test";
import { save } from "../src/server/memory/save.ts";
import { stats } from "../src/server/progress/stats.ts";
import { addDays } from "../src/server/time.ts";
import { fakeStore } from "./helpers.ts";

const km = (value: number) => [{ name: "distance", value }];
const run = (start: string) => ({ title: "Run", type: "run", start, silence: "done" as const, measures: km(10) });

async function runner() {
  const fake = await fakeStore();
  const saved = await save(fake.store, {
    measures: [{ name: "distance", unit: "km", daily: "sum" }],
    planned: [run("2026-12-14"), run("2026-12-16"), run("2026-12-18")],
  });
  return { ...fake, planned: fake.ids(saved, "planned") };
}
const week = { name: "distance", from: "2026-12-14", to: "2026-12-20" };

test("a silent week counts its planned volume, shown as supposed", async () => {
  const { store } = await runner();
  const s = await stats(store, week);
  assert.deepEqual([s.value, s.supposed, s.days, s.days_supposed], [30, 30, 3, 3]);
});

test("told, missed and vaguely told sessions each count for what they are", async () => {
  const { store, planned } = await runner();
  await save(store, {
    entries: [
      { type: "run", title: "12 km", day: "2026-12-14", planned_id: planned[0]!, measures: km(12) },
      { type: "run", title: "Heavy legs", day: "2026-12-19", planned_id: planned[2]! },
    ],
    planned: [{ id: planned[1]!, said: "not_done" }],
  });
  const s = await stats(store, { ...week, by: "day" });
  assert.deepEqual([s.value, s.supposed], [22, 10]);
  assert.deepEqual(s.buckets.map((b) => [b.start, b.value]), [["2026-12-14", 12], ["2026-12-19", 10]]);
});

test("a session confirmed as planned is not supposed", async () => {
  const { store, planned } = await runner();
  await save(store, { planned: [{ id: planned[0]!, said: "confirmed" }] });
  assert.equal((await stats(store, week)).supposed, 20);
});

test("a session open for the week counts as soon as it is confirmed", async () => {
  const { store } = await runner();
  await save(store, { planned: [{ ...run("2026-12-21"), end: "2026-12-27", said: "confirmed" }] });
  const s = await stats(store, { name: "distance", from: "2026-12-21" });
  assert.deepEqual([s.value, s.supposed], [10, 0]);
});

test("future sessions never count", async () => {
  const { store } = await runner();
  await save(store, { planned: [run("2026-12-24"), run("2026-12-30")] });
  assert.equal((await stats(store, { name: "distance", to: "2026-12-31" })).value, 30);
});

test("only complete days enter the food average", async () => {
  const { store } = await fakeStore();
  const meal = (day: string, value: number, range = {}) => ({
    type: "meal", title: "Meal", day, estimated: true, measures: [{ name: "energy", value, ...range }],
  });
  await save(store, {
    measures: [{ name: "energy", unit: "kcal", daily: "sum", domain: "Nutrition" }],
    entries: [
      meal("2026-12-20", 900, { low: 800, high: 1000 }),
      meal("2026-12-20", 1300, { low: 1100, high: 1500 }),
      meal("2026-12-21", 350),
      meal("2026-12-23", 2400),
    ],
    coverage: [
      { day: "2026-12-20", domain: "nutrition", state: "complete" },
      { day: "2026-12-21", domain: "nutrition", state: "partial" },
      { day: "2026-12-23", domain: "nutrition", state: "complete" },
    ],
  });
  const s = await stats(store, { name: "energy", agg: "mean", from: "2026-12-18", to: "2026-12-24" });
  assert.deepEqual([s.value, s.low, s.high], [2300, 2150, 2450]);
  assert.deepEqual([s.days, s.days_incomplete, s.days_unknown], [2, 1, 4]);
  // A sum keeps the lonely breakfast, but says that a day is only partly told.
  const sum = await stats(store, { name: "energy", agg: "sum", from: "2026-12-18", to: "2026-12-24" });
  assert.deepEqual([sum.value, sum.days_incomplete, sum.incomplete_counted], [4950, 1, true]);
});

test("weight is averaged per day and its trend is per week", async () => {
  const { store } = await fakeStore();
  await save(store, {
    measures: [{ name: "weight", unit: "kg", daily: "mean" }],
    entries: Array.from({ length: 15 }, (_, i) => ({
      type: "measurement", title: "Weigh-in", day: addDays("2026-12-01", i), measures: [{ name: "weight", value: 80 - i / 7 }],
    })),
  });
  const s = await stats(store, { name: "weight", agg: "last", from: "2026-12-01", by: "week" });
  assert.equal(s.trend_per_week, -1);
  assert.equal(s.value, 78);
  assert.equal(s.buckets.length, 3);
});

test("no data gives no figure instead of zero", async () => {
  const { store } = await fakeStore();
  await save(store, { measures: [{ name: "weight", unit: "kg", daily: "mean" }] });
  assert.deepEqual([(await stats(store, { name: "weight" })).value, (await stats(store, { name: "weight" })).trend_per_week], [null, null]);
});

test("a guess says that it is one, and a measured figure after it does not", async () => {
  const { store } = await fakeStore();
  const weigh = (day: string, value: number, estimated: boolean) => ({ type: "weight", title: "Weight", day, estimated, measures: [{ name: "weight", value }] });
  await save(store, { measures: [{ name: "weight", unit: "kg", daily: "mean" }], entries: [weigh("2026-12-20", 83, true)] });
  assert.equal((await stats(store, { name: "weight", agg: "last" })).estimated, true);
  await save(store, { entries: [weigh("2026-12-21", 81, false)] });
  assert.equal((await stats(store, { name: "weight", agg: "last" })).estimated, undefined);
});
