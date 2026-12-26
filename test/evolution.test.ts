import assert from "node:assert/strict";
import { test } from "node:test";
import { essential, more } from "../src/server/coach/context.ts";
import { save } from "../src/server/memory/save.ts";
import { page } from "../src/server/page/page.ts";
import { evolution } from "../src/server/progress/evolution.ts";
import { rhythm } from "../src/server/progress/planned.ts";
import { stats } from "../src/server/progress/stats.ts";
import { fakeStore } from "./helpers.ts";

test("every figure shows, under sport, nutrition or health, and only its own for one activity", async () => {
  const { store } = await fakeStore();
  const done = (type: string, day: string, minutes: number, more: { name: string; value: number }) => ({ type, title: type, day, measures: [{ name: "durée", value: minutes }, more] });
  await save(store, {
    measures: [
      { name: "durée", unit: "min", daily: "sum" }, { name: "distance", unit: "km", daily: "sum" }, { name: "blocs", unit: "", daily: "sum" },
      { name: "poids", unit: "kg", daily: "mean" }, { name: "humeur", unit: "/10", daily: "mean" }, { name: "calories", unit: "kcal", daily: "sum", domain: "nutrition" },
    ],
    entries: [
      ...["2026-12-20", "2026-12-22"].flatMap((day) => [done("course", day, 60, { name: "distance", value: 10 }), done("bloc", day, 90, { name: "blocs", value: 8 })]),
      ...["2026-12-20", "2026-12-22"].map((day) => ({ type: "note", title: "Note", day, measures: [{ name: "poids", value: 70 }, { name: "humeur", value: 7 }] })),
    ],
    views: [{ spec: { title: "Mot", type: "text", body: "Doucement." } }],
  });
  const names = async (filter: object) => (await evolution(store, { days: "28", ...filter })).trends.map((x) => x.name);
  const all = await evolution(store, { days: "28" });
  const under = async (field: string) => (await evolution(store, { days: "28" })).trends.filter((x) => x.field === field).map((x) => x.name).sort();
  assert.deepEqual([await under("sport"), await under("nutrition"), await under("health"), all.totals], [["blocs", "distance", "durée"], [], ["humeur", "poids"], { sessions: 4, per_week: 4 }]);
  const meals = ["2026-12-20", "2026-12-22"].map((day) => ({ type: "repas", title: "Repas", day, measures: [{ name: "calories", value: 2000 }] }));
  await save(store, { entries: meals, coverage: meals.map(({ day }) => ({ day, domain: "nutrition", state: "complete" as const })) });
  assert.deepEqual((await evolution(store, { days: "90" })).trends.filter((x) => x.field === "nutrition").map((x) => [x.nutrient, x.agg, x.value]), [["calories", "mean", 2000]], "food is a day on average, never a total");
  assert.deepEqual((await names({ type: "course" })).sort(), ["distance", "durée"]);
  assert.deepEqual((await evolution(store, { days: "28", type: "course" })).totals, { sessions: 2, per_week: 2 });
  assert.equal((await stats(store, { name: "durée", type: "bloc" })).value, 180);
  assert.ok((await names({ type: "note" })).includes("humeur"));
  assert.deepEqual((await page(store)).views.map((v) => v.title), ["Mot"]);
});

test("the period they pick changes the figures, and what the coach says of it", async () => {
  const { store } = await fakeStore();
  await save(store, {
    measures: [{ name: "distance", unit: "km", daily: "sum" }],
    entries: [["2026-08-10", 7], ["2026-11-20", 10], ["2026-12-20", 12], ["2026-12-22", 8]].map(([day, value]) => ({ type: "course", title: "Course", day: String(day), measures: [{ name: "distance", value: Number(value) }] })),
    documents: [
      { kind: "constraints", title: "Règles", body: "Rien.", load: "always" },
      { kind: "look_back", title: "4 semaines", body: "Tu reprends.", load: "search", from: "2026-11-27", to: "2026-12-24" },
      { kind: "look_back", title: "3 mois", body: "Un creux en octobre.", load: "search", from: "2026-09-26", to: "2026-12-24" },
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
  const run = (start: string, said?: "not_done") => ({ title: "Course", type: "Course", start, silence: "done" as const, ...(said ? { said } : {}) });
  const played = (day: string) => ({ type: "tennis", title: "Match", day, measures: [{ name: "durée", value: 60 }] });
  assert.deepEqual((await rhythm(store)).lines, [{ type: null, weeks: [] }]);
  await save(store, { measures: [{ name: "durée", unit: "min", daily: "sum" }], entries: [played("2026-12-17")] });
  const before = await rhythm(store);
  assert.deepEqual(before.lines[0]!.weeks.map((w) => [w.done, w.agreed, w.over]), [[1, false, true], [0, false, false]], "without a program, what was done shows alone");
  await save(store, {
    planned: [run("2026-12-01"), run("2026-12-03", "not_done"), run("2026-12-15"), { ...run("2026-12-16"), title: "Nage", type: "natation" }, run("2026-12-22"), run("2026-12-26")],
    entries: [played("2026-11-25")],
  });
  const { early, lines: [all, ...sports] } = await rhythm(store);
  assert.ok(early);
  assert.deepEqual(all, { type: null, weeks: [
    { start: "2026-11-23", planned: 0, done: 1, supposed: 0, agreed: false, over: true },
    { start: "2026-11-30", planned: 2, done: 1, supposed: 1, agreed: true, over: true },
    { start: "2026-12-07", planned: 0, done: 0, supposed: 0, agreed: true, over: true },
    { start: "2026-12-14", planned: 2, done: 3, supposed: 2, agreed: true, over: true },
    { start: "2026-12-21", planned: 2, done: 1, supposed: 1, agreed: true, over: false },
  ] });
  assert.deepEqual(sports.map((x) => [x.type, x.weeks.length]), [["course", 4], ["tennis", 5], ["natation", 2]]);
  await save(store, { planned: [run("2026-11-17")] });
  const later = await rhythm(store);
  assert.deepEqual([later.early, later.lines[0]!.weeks.at(-1)!.start], [false, "2026-12-14"], "this week would end the curve with a fall");
});
