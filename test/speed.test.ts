import assert from "node:assert/strict";
import { test } from "node:test";
import { save } from "../src/server/memory/save.ts";
import { evolution } from "../src/server/progress/evolution.ts";
import { stats } from "../src/server/progress/stats.ts";
import { ask, changed, forgetAnswers, openOn, recall } from "../src/web/lib/answers.ts";
import { fakeStore } from "./helpers.ts";

const days = ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22"];

test("ten measures take as many trips to the database as two", async () => {
  const trips = async (count: number) => {
    const { store } = await fakeStore();
    const names = Array.from({ length: count }, (_, i) => `figure ${i}`);
    await save(store, {
      labels: names.map((name) => ({ kind: "measure", name, unit: "", daily: "mean" })),
      moments: days.map((day) => ({ log: "note", title: "Figures", day, figures: Object.fromEntries(names.map((name) => [name, 1])) })),
    });
    const [all, seen] = [store.db.all.bind(store.db), [] as string[]];
    store.db.all = ((sql: string, ...args: never[]) => (seen.push(sql), all(sql, ...args))) as typeof store.db.all;
    assert.equal((await evolution(store, { days: "90" })).trends.length, count);
    return seen.length;
  };
  assert.equal(await trips(10), await trips(2));
});

test("what was read at once is read again after a change", async () => {
  const { store } = await fakeStore();
  await save(store, { labels: [{ kind: "measure", name: "laps", unit: "", daily: "sum" }], moments: [{ log: "swim", title: "Swim", figures: { laps: 10 } }] });
  const total = async () => (await stats(store, { measure: "laps", agg: "sum", from: "2026-12-01" })).value;
  await store.gather([(await store.measures())[0]!.id], "2026-01-01");
  assert.equal(await total(), 10);
  await save(store, { moments: [
    { log: "swim", title: "Swim", figures: { laps: 5 } },
    { activity: "swim", title: "Swim", day: "2026-12-22", status: "planned", planned: { laps: 20 } },
  ] });
  assert.equal(await total(), 35);
});

test("the page keeps the latest answer, and nothing once signed out", async () => {
  const waiting: ((data: unknown) => void)[] = [];
  const get = () => new Promise<unknown>((done) => waiting.push(done));
  const early = ask("page", get);
  assert.equal(ask("page", get), early, "asked once");
  changed(get);
  const late = ask("page", get);
  waiting[1]!("after");
  waiting[0]!("before");
  await Promise.all([early, late]);
  assert.equal(recall("page")?.data, "after");
  recall("page")!.day = "2020-01-01";
  openOn("page");
  assert.equal(recall("page"), undefined, "yesterday's page is not today's");
  const leaving = ask("page", get);
  forgetAnswers();
  waiting[2]!("too late");
  await leaving;
  assert.equal(recall("page"), undefined);
});
