import assert from "node:assert/strict";
import { test } from "node:test";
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
