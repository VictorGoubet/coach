import assert from "node:assert/strict";
import { test } from "node:test";
import { save } from "../src/server/memory/save.ts";
import { nutrition } from "../src/server/page/nutrition.ts";
import { fakeStore } from "./helpers.ts";

const measures = [
  { name: "protéines", unit: "g", daily: "sum" as const, domain: "nutrition" },
  { name: "calories", unit: "kcal", daily: "sum" as const, domain: "nutrition" },
  { name: "distance", unit: "km", daily: "sum" as const },
];
const meal = (day: string, title: string, value: number) => ({ type: "Repas", title, day, estimated: true, measures: [{ name: "calories", value, low: value - 100, high: value + 100 }] });

test("nothing told is no data, never zero", async () => {
  const { store } = await fakeStore();
  const { days, figures, dishes, plan, energy } = await nutrition(store);
  assert.deepEqual([days.length, days.flatMap((d) => d.meals), figures, dishes, plan, energy], [7, [], [], [], null, null]);
});

test("each day has its meals, and only the days told in full make an average", async () => {
  const { store } = await fakeStore();
  const today = await store.today();
  await save(store, {
    measures,
    entries: [meal("2026-12-21", "Midi", 900), meal("2026-12-21", "Soir", 1100), meal("2026-12-22", "Midi", 700), { type: "repas", title: "Pizza", day: "2026-12-20" }, { type: "course", title: "Footing", day: "2026-12-21", measures: [{ name: "distance", value: 8 }] }],
    coverage: [{ day: "2026-12-21", domain: "nutrition", state: "complete" }],
    targets: [{ name: "calories", value: 2200, max: 2400, per: "day" }, { name: "protéines", value: 120, per: "week" }],
    documents: [{ kind: "nutrition", title: "Repas", body: "Des protéines à chaque repas.", load: "always" }],
  });
  const found = await nutrition(store);
  assert.equal(found.days.at(-1)!.day, today);
  assert.deepEqual(found.days.filter((d) => d.meals.length).map((d) => [d.day, d.complete, d.meals.map((e) => e.title)]), [["2026-12-20", false, ["Pizza"]], ["2026-12-21", true, ["Midi", "Soir"]], ["2026-12-22", false, ["Midi"]]]);
  assert.deepEqual(found.figures.map((f) => [f.measure.name, f.target, f.stats.buckets.map((b) => [b.start, b.value, b.low, b.high]), f.average]), [
    ["calories", { value: 2200, max: 2400 }, [["2026-12-21", 2000, 1800, 2200], ["2026-12-22", 700, 600, 800]], { value: 2000, low: 1800, high: 2200, days: 1 }],
  ]);
  assert.equal(found.plan!.title, "Repas");
});

test("no target of food for someone young, or who hides the figures of the body", async () => {
  const { store } = await fakeStore();
  await save(store, { measures, targets: [{ name: "calories", value: 2200, per: "day" }], entries: [meal("2026-12-22", "Midi", 700)], person: { born: "2012-01-01" } });
  assert.deepEqual((await nutrition(store)).figures.map((f) => f.target), [null]);
});
