import assert from "node:assert/strict";
import { test } from "node:test";
import { essential, more } from "../src/server/coach/context.ts";
import { save } from "../src/server/memory/save.ts";
import { evolution } from "../src/server/progress/evolution.ts";
import { rhythm } from "../src/server/progress/planned.ts";
import { stats } from "../src/server/progress/stats.ts";
import { fakeStore } from "./helpers.ts";

test("every figure shows, under sport, nutrition or health, and only its own for one activity", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: [
      { kind: "measure", name: "durée", unit: "min", daily: "sum" },
      { kind: "measure", name: "distance", unit: "km", daily: "sum" },
      { kind: "measure", name: "blocs", unit: "", daily: "sum" },
      { kind: "measure", name: "poids", unit: "kg", daily: "mean" },
      { kind: "measure", name: "humeur", unit: "/10", daily: "mean" },
      { kind: "measure", name: "calories", unit: "kcal", daily: "sum", area: "food" },
    ],
    moments: [
      { activity: "course", title: "course", day: "2026-12-20", figures: { durée: 60, distance: 10 } },
      { activity: "bloc", title: "bloc", day: "2026-12-20", figures: { durée: 90, blocs: 8 } },
      { activity: "course", title: "course", day: "2026-12-22", figures: { durée: 60, distance: 10 } },
      { activity: "bloc", title: "bloc", day: "2026-12-22", figures: { durée: 90, blocs: 8 } },
      { log: "note", title: "Note", day: "2026-12-20", figures: { poids: 70, humeur: 7 } },
      { log: "note", title: "Note", day: "2026-12-22", figures: { poids: 70, humeur: 7 } },
    ],
  });
  const names = async (filter: object) => (await evolution(store, { days: "28", ...filter })).trends.map((x) => x.name);
  const all = await evolution(store, { days: "28" });
  const under = async (field: string) => (await evolution(store, { days: "28" })).trends.filter((x) => x.field === field).map((x) => x.name).sort();
  assert.deepEqual([await under("sport"), await under("nutrition"), await under("health"), all.totals], [["blocs", "distance", "durée"], [], ["humeur", "poids"], { sessions: 4, per_week: 4 }]);
  await save(store, { moments: ["2026-12-20", "2026-12-22"].map((day) => ({ meal: "repas", title: "Repas", day, figures: { calories: 2000 }, whole_day: true })) });
  assert.deepEqual((await evolution(store, { days: "90" })).trends.filter((x) => x.field === "nutrition").map((x) => [x.nutrient, x.agg, x.value]), [["calories", "mean", 2000]], "food is a day on average, never a total");
  assert.deepEqual((await names({ type: "course" })).sort(), ["distance", "durée"]);
  assert.deepEqual((await evolution(store, { days: "28", type: "course" })).totals, { sessions: 2, per_week: 2 });
  assert.equal((await stats(store, { measure: "durée", of: "bloc" })).value, 180);
  assert.ok((await names({ type: "note" })).includes("humeur"));
});

test("the period they pick changes the figures, and what the coach says of it", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: [{ kind: "measure", name: "distance", unit: "km", daily: "sum" }],
    moments: [
      { activity: "course", title: "Course", day: "2026-08-10", figures: { distance: 7 } },
      { activity: "course", title: "Course", day: "2026-11-20", figures: { distance: 10 } },
      { activity: "course", title: "Course", day: "2026-12-20", figures: { distance: 12 } },
      { activity: "course", title: "Course", day: "2026-12-22", figures: { distance: 8 } },
    ],
    notes: [
      { topic: "constraints", title: "Règles", text: "Rien.", recall: "always" },
      { topic: "look_back", title: "4 semaines", text: "Tu reprends.", recall: "search", from: "2026-11-27", to: "2026-12-24" },
      { topic: "look_back", title: "3 mois", text: "Un creux en octobre.", recall: "search", from: "2026-09-26", to: "2026-12-24" },
    ],
  });
  const over = async (days: string) => {
    const { trends: [distance], look_back } = await evolution(store, { days });
    return [distance?.by, distance?.value, look_back?.doc?.body, look_back?.due];
  };
  assert.deepEqual(await over("28"), ["day", 20, "Tu reprends.", false]);
  assert.deepEqual(await over("90"), ["week", 30, "Un creux en octobre.", false]);
  assert.deepEqual(await over("365"), ["week", 37, undefined, true]);
  assert.deepEqual(await over("3650"), ["month", 37, undefined, false]);
  assert.equal((await evolution(store, { days: "28", type: "course" })).look_back, null);
  assert.match(await essential(store), /look back is missing or old.*the last 365 days/);
  assert.match(await more(store), /look back on the last 365 days\n- 4 sessions/);
});

test("week after week, what was done next to what was planned, from the first session and before any program", async () => {
  const { store } = await fakeStore();
  assert.deepEqual((await rhythm(store)).lines, [{ type: null, weeks: [] }]);
  await save(store, {
    labels: [{ kind: "measure", name: "durée", unit: "min", daily: "sum" }],
    moments: [{ activity: "tennis", title: "Match", day: "2026-12-17", figures: { durée: 60 } }],
  });
  const before = await rhythm(store);
  assert.deepEqual(before.lines[0]!.weeks.map((w) => [w.done, w.agreed, w.over]), [[1, false, true], [0, false, false]], "without a program, what was done shows alone");
  await save(store, { moments: [
    { activity: "tennis", title: "Match", day: "2026-11-25", figures: { durée: 60 } },
    { activity: "Course", title: "Course", day: "2026-12-01", status: "planned" },
    { activity: "Course", title: "Course", day: "2026-12-03", status: "missed" },
    { activity: "Course", title: "Course", day: "2026-12-15", status: "planned" },
    { activity: "natation", title: "Nage", day: "2026-12-16", status: "planned" },
    { activity: "Course", title: "Course", day: "2026-12-22", status: "planned" },
    { activity: "Course", title: "Course", day: "2026-12-26" },
  ] });
  const { early, lines: [all, ...sports] } = await rhythm(store);
  assert.ok(early);
  assert.deepEqual(all, { type: null, weeks: [
    { start: "2026-11-23", planned: 0, done: 1, assumed: 0, agreed: false, over: true },
    { start: "2026-11-30", planned: 2, done: 1, assumed: 1, agreed: true, over: true },
    { start: "2026-12-07", planned: 0, done: 0, assumed: 0, agreed: true, over: true },
    { start: "2026-12-14", planned: 2, done: 3, assumed: 2, agreed: true, over: true },
    { start: "2026-12-21", planned: 2, done: 1, assumed: 1, agreed: true, over: false },
  ] });
  assert.deepEqual(sports.map((x) => [x.type, x.weeks.length]), [["course", 4], ["tennis", 5], ["natation", 2]]);
  await save(store, { moments: [{ activity: "Course", title: "Course", day: "2026-11-17", status: "planned" }] });
  const later = await rhythm(store);
  assert.deepEqual([later.early, later.lines[0]!.weeks.at(-1)!.start], [false, "2026-12-14"], "this week would end the curve with a fall");
});
