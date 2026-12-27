import assert from "node:assert/strict";
import { test } from "node:test";
import { save } from "../src/server/memory/save.ts";
import { nutrition } from "../src/server/page/nutrition.ts";
import { page } from "../src/server/page/page.ts";
import { addDays } from "../src/server/time.ts";
import { fakeStore } from "./helpers.ts";

const labels = [
  { kind: "measure", name: "protéines", unit: "g", daily: "sum" as const, area: "food" as const },
  { kind: "measure", name: "calories", unit: "kcal", daily: "sum" as const, area: "food" as const },
  { kind: "measure", name: "distance", unit: "km", daily: "sum" as const },
];
const meal = (day: string, title: string, value: number) => ({ meal: "Repas", title, day, figures: { calories: [value - 100, value + 100] as [number, number] } });

test("nothing told is no data, never zero", async () => {
  const { store } = await fakeStore();
  const { days, figures, plan, week } = await nutrition(store);
  assert.deepEqual([days.length, days.flatMap((d) => d.meals), figures, plan, week], [28, [], [], null, null]);
});

test("each day has its meals, as a range", async () => {
  const { store } = await fakeStore();
  const today = await store.today();
  await save(store, {
    labels,
    moments: [
      { ...meal("2026-12-21", "Midi", 900), whole_day: true }, meal("2026-12-21", "Soir", 1100), meal("2026-12-22", "Midi", 700),
      { meal: "repas", title: "Pizza", day: "2026-12-20" }, { activity: "course", title: "Footing", day: "2026-12-21", figures: { distance: 8 } },
    ],
    targets: [{ measure: "calories", value: 2200, max: 2400, per: "day" }, { measure: "protéines", value: 120, per: "week" }],
    notes: [{ topic: "nutrition", title: "Repas", text: "Des protéines à chaque repas.", recall: "always" }],
  });
  const found = await nutrition(store);
  assert.equal(found.days.at(-1)!.day, today);
  assert.deepEqual(found.days.filter((d) => d.meals.length).map((d) => [d.day, d.complete, d.meals.map((e) => e.title)]), [["2026-12-20", false, ["Pizza"]], ["2026-12-21", true, ["Midi", "Soir"]], ["2026-12-22", false, ["Midi"]]]);
  assert.deepEqual(found.figures.map((f) => [f.measure.name, f.target, f.days]), [
    ["calories", { min: 2200, max: 2400 }, { "2026-12-21": { value: 2000, low: 1800, high: 2200 }, "2026-12-22": { value: 700, low: 600, high: 800 } }],
  ]);
  assert.equal(found.plan!.title, "Repas");
});

test("no target of food for someone young, or who hides the figures of the body", async () => {
  const { store } = await fakeStore();
  await save(store, { labels, targets: [{ measure: "calories", value: 2200, per: "day" }], moments: [meal("2026-12-22", "Midi", 700)], person: { born: "2012-01-01" } });
  assert.deepEqual((await nutrition(store)).figures.map((f) => f.target), [null]);
});

const food = ([calories, protéines, Glucides, lipides, fibres]: number[], day: string) => ({
  meal: "repas", title: "Tout", day, figures: { calories: calories!, protéines: protéines!, Glucides: Glucides!, lipides: lipides!, fibres: fibres! },
});
const weighed = (day: string) => ({ log: "pesée", title: "Balance", day, figures: { poids: 80 } });
const parts = [...labels, ...["Glucides", "lipides", "fibres"].map((name) => ({ kind: "measure", name, unit: "g", daily: "sum" as const, area: "food" as const })), { kind: "measure", name: "poids", unit: "kg", daily: "mean" as const }];

test("the balance looks at complete days only, and their own target comes first", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: parts,
    moments: [
      weighed("2026-12-01"), { ...food([2000, 120, 250, 60, 30], "2026-12-21"), whole_day: true }, { ...food([2000, 60, 250, 100, 10], "2026-12-22"), whole_day: true },
      food([500, 5, 20, 40, 1], "2026-12-23"),
    ],
  });
  const seen = async () => (await nutrition(store)).days.slice(-4).map((d) => d.balance && [d.balance.good, d.balance.known, d.balance.off.map((x) => x.name)]);
  assert.deepEqual(await seen(), [[4, 4, []], [1, 4, ["protéines", "lipides", "fibres"]], null, null]);
  assert.deepEqual((await nutrition(store)).week!.off.map((x) => [x.name, x.value]), [["protéines", 90], ["fibres", 20]]);
  await save(store, { targets: [{ measure: "calories", value: 2200, per: "day" }] });
  assert.deepEqual((await nutrition(store)).figures.find((f) => f.key === "calories")!.target, { min: 2200, max: 2200 }, "calories are never a floor");
  await save(store, { targets: [{ measure: "protéines", value: 55, max: 70, per: "day" }] });
  assert.deepEqual((await seen())[1], [2, 4, ["lipides", "fibres"]]);
});

test("a day burns what the watch says, otherwise an estimate and its sport", async () => {
  const { store } = await fakeStore();
  await save(store, {
    person: { born: "1990-01-01", sex: "male", height: 180, watch: "always" },
    labels: [...parts, { kind: "measure", name: "dépense énergétique", unit: "kcal", daily: "sum" }, { kind: "measure", name: "énergie en séance", unit: "kcal", daily: "sum" }],
    moments: [
      weighed("2026-12-01"), { activity: "course", title: "Footing", day: "2026-12-21", figures: { "énergie en séance": 500 } },
      ...Object.entries({ "2026-12-22": 2900, "2026-12-23": 900, "2026-12-24": 1800 }).map(([day, burned]) => ({ log: "journée", title: "Montre", day, figures: { "dépense énergétique": burned } })),
    ],
  });
  const burned = (await nutrition(store)).days.slice(-5).map((d) => d.burned!);
  const still = burned[0]!;
  assert.ok(still.low > 2000 && still.high < 3300);
  assert.deepEqual(burned.slice(1), [{ low: still.low + 500, high: still.high + 500 }, { low: 2900, high: 2900 }, still, still]);
  await save(store, { person: { body: false } });
  assert.deepEqual((await nutrition(store)).days.map((d) => d.burned).filter(Boolean), []);
});

test("a planned meal is no session", async () => {
  const { store } = await fakeStore();
  const today = await store.today();
  await save(store, { moments: [
    { meal: "repas", title: "Raclette", day: addDays(today, 1) },
    { meal: "restaurant", title: "Restaurant", day: addDays(today, 1) },
    { meal: "repas", title: "Déjeuner", day: today, status: "planned" },
    { activity: "course", title: "Footing", day: addDays(today, 1) },
  ] });
  const { week } = await page(store);
  assert.deepEqual(week.flatMap((d) => d.planned).map((p) => p.title), ["Footing"]);
  assert.deepEqual((await nutrition(store)).days.at(-1)!.planned.map((p) => p.title), ["Déjeuner"]);
});

test("which side of the target is good follows what they want to weigh", async () => {
  const { store } = await fakeStore();
  const fine = async (key: string) => (await nutrition(store)).figures.find((f) => f.key === key)!.fine;
  await save(store, {
    labels: parts,
    moments: [weighed("2026-12-21"), food([2000, 100, 250, 60, 30], "2026-12-21")],
    targets: [{ measure: "calories", value: 2000, per: "day" }, { measure: "protéines", value: 120, max: 150, per: "day" }],
  });
  assert.deepEqual(await fine("calories"), { min: 1800, max: 2200 }, "nothing says which way: near it is good");
  assert.ok(await fine("carbs"), "no day is complete yet: the calories agreed on give the usual range");
  await save(store, { targets: [{ measure: "poids", value: 75 }] });
  assert.deepEqual(await fine("calories"), { min: 1500, max: 2000 }, "under is good, but not without end");
  await save(store, { targets: [{ measure: "poids", value: 85 }] });
  assert.deepEqual(await fine("calories"), { min: 2000, max: null });
  assert.deepEqual(await fine("protein"), { min: 120, max: null });
  await save(store, { person: { born: "2012-01-01" } });
  assert.equal(await fine("calories"), null, "no figure to reach for someone young");
});
