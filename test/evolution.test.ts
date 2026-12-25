import assert from "node:assert/strict";
import { test } from "node:test";
import { essential, more } from "../src/server/coach/context.ts";
import { save } from "../src/server/memory/save.ts";
import { page } from "../src/server/page/page.ts";
import { evolution } from "../src/server/progress/evolution.ts";
import { stats } from "../src/server/progress/stats.ts";
import { fakeStore } from "./helpers.ts";

test("each figure is found in one place: in common, health, or the activity that gives it", async () => {
  const { store } = await fakeStore();
  const done = (type: string, day: string, minutes: number, more: { name: string; value: number }) => ({ type, title: type, day, measures: [{ name: "durée", value: minutes }, more] });
  await save(store, {
    measures: [
      { name: "durée", unit: "min", daily: "sum" }, { name: "distance", unit: "km", daily: "sum" }, { name: "blocs", unit: "", daily: "sum" },
      { name: "poids", unit: "kg", daily: "mean" }, { name: "humeur", unit: "/10", daily: "mean" },
    ],
    entries: [
      ...["2026-12-20", "2026-12-22"].flatMap((day) => [done("course", day, 60, { name: "distance", value: 10 }), done("bloc", day, 90, { name: "blocs", value: 8 })]),
      ...["2026-12-20", "2026-12-22"].map((day) => ({ type: "note", title: "Note", day, measures: [{ name: "poids", value: 70 }, { name: "humeur", value: 7 }] })),
    ],
    views: [{ spec: { title: "Humeur", type: "line", name: "humeur", agg: "mean", by: "day", days: 30 } }, { spec: { title: "Mot", type: "text", body: "Doucement." } }],
  });
  const names = async (filter: object) => (await evolution(store, { days: "28", ...filter })).trends.map((x) => x.name);
  const all = await evolution(store, { days: "28" });
  assert.deepEqual([all.trends.map((x) => x.name), all.views.map((v) => v.title), all.totals], [["durée"], ["Humeur"], { sessions: 4, per_week: 4 }]);
  assert.deepEqual(await names({ health: "" }), ["poids"]);
  assert.deepEqual((await names({ type: "course" })).sort(), ["distance", "durée"]);
  assert.deepEqual((await evolution(store, { days: "28", type: "course" })).totals, { sessions: 2, per_week: 2 });
  assert.equal((await stats(store, { name: "durée", type: "bloc" })).value, 180);
  assert.ok((await names({ type: "note" })).includes("humeur"));
  assert.deepEqual((await page(store)).views.map((v) => v.title), ["Mot"]);
});

test("the period they pick changes the figures the coach chose, and what the coach says of it", async () => {
  const { store } = await fakeStore();
  await save(store, {
    measures: [{ name: "distance", unit: "km", daily: "sum" }],
    entries: [["2026-08-10", 7], ["2026-11-20", 10], ["2026-12-20", 12], ["2026-12-22", 8]].map(([day, value]) => ({ type: "course", title: "Course", day: String(day), measures: [{ name: "distance", value: Number(value) }] })),
    views: [{ spec: { title: "Km", type: "bars", name: "distance", agg: "sum", by: "week", days: 30 } }, { spec: { title: "Total", type: "number", name: "distance", agg: "sum", days: 7 } }],
    documents: [
      { kind: "constraints", title: "Règles", body: "Rien.", load: "always" },
      { kind: "look_back", title: "4 semaines", body: "Tu reprends.", load: "search", from: "2026-11-27", to: "2026-12-24" },
      { kind: "look_back", title: "3 mois", body: "Un creux en octobre.", load: "search", from: "2026-09-26", to: "2026-12-24" },
    ],
  });
  const over = async (days: string) => {
    const { views: [bars, total], look_back } = await evolution(store, { days });
    assert.ok(bars?.type === "bars" && total?.type === "number");
    return [bars.by, bars.regrouped, bars.stats.value, total.stats.value, look_back?.doc?.body, look_back?.due];
  };
  assert.deepEqual(await over("28"), ["week", false, 20, 20, "Tu reprends.", false]);
  assert.deepEqual(await over("90"), ["week", false, 30, 30, "Un creux en octobre.", false]);
  assert.deepEqual(await over("365"), ["week", false, 37, 37, undefined, true]);
  assert.deepEqual(await over("3650"), ["month", true, 37, 37, undefined, false]);
  assert.equal((await evolution(store, { days: "28", type: "course" })).look_back, null);
  assert.match(await essential(store), /look back is missing or old.*the last 365 days/);
  assert.match(await more(store), /look back on the last 365 days\n- 4 sessions/);
});
