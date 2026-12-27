import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK_LIMIT, essential, more, turn } from "../src/server/coach/context.ts";
import { save } from "../src/server/memory/save.ts";
import { addDays } from "../src/server/time.ts";
import { fakeStore } from "./helpers.ts";

const run = (day: string) => ({ activity: "run", title: "Run 10 km", day, status: "planned" as const, how: "Easy pace" });
const constraints = { topic: "constraints", title: "Constraints", text: "Fixed volume: 4 × 2 km and 3 × 45 min.", recall: "always" as const };

test("a first start asks for the setup and knows the date", async () => {
  const text = await essential((await fakeStore()).store);
  assert.match(text, /Thursday,? 24 December 2026, 10:00/);
  assert.match(text, /FIRST MEETING/);
});

test("today, tomorrow and the constraints are there", async () => {
  const { store } = await fakeStore();
  await save(store, {
    person: { name: "Alex" },
    moments: [
      { activity: "run", title: "Run 10 km", day: "2026-12-24", status: "planned", how: "Easy pace" },
      { activity: "run", title: "Strength B", day: "2026-12-25", how: "Easy pace" },
      { activity: "run", title: "Run 10 km", day: "2027-01-02", how: "Easy pace" },
    ],
    notes: [{ topic: "constraints", title: "Constraints", text: "Fixed volume: 4 × 2 km and 3 × 45 min.", recall: "always" }],
  });
  const text = await essential(store);
  assert.match(text, /Coach context for Alex/);
  assert.match(text, /## Today\n- \[moment 1\].*Run 10 km \(planned\)\nEasy pace/);
  assert.match(text, /## Tomorrow\n- \[moment 2\].*Strength B/);
  assert.match(text, /Fixed volume: 4 × 2 km/);
  assert.doesNotMatch(text, /FIRST MEETING|program ends/);
});

test("a program about to run out and a review due are announced", async () => {
  const { store } = await fakeStore();
  await save(store, {
    moments: [{ activity: "run", title: "Run 10 km", day: "2026-12-27", how: "Easy pace" }],
    notes: [
      { topic: "constraints", title: "Constraints", text: "Fixed volume: 4 × 2 km and 3 × 45 min.", recall: "always" },
      { topic: "strategy", title: "Less leg volume", text: "…", recall: "session", back_on: "2026-12-20" },
    ],
  });
  const text = await essential(store);
  assert.match(text, /last planned item is on Sunday,? 27 December/);
  assert.match(text, /Review to do: "Less leg volume"/);
});

test("a far-off race does not hide that the program runs out", async () => {
  const { store } = await fakeStore();
  await save(store, {
    moments: [{ activity: "run", title: "Run 10 km", day: "2026-12-25", how: "Easy pace" }, { activity: "run", title: "Run 10 km", day: "2027-04-11", how: "Easy pace" }],
    notes: [{ topic: "constraints", title: "Constraints", text: "Fixed volume: 4 × 2 km and 3 × 45 min.", recall: "always" }],
  });
  assert.match(await essential(store), /last planned item is on Friday,? 25 December/);
  await save(store, { moments: [{ activity: "run", title: "Run 10 km", day: "2027-01-02", how: "Easy pace" }] });
  assert.doesNotMatch(await essential(store), /program ends/);
});

test("a long silence is noticed when starting and when a conversation resumes", async () => {
  const { store, say, on } = await fakeStore();
  await save(store, { notes: [{ topic: "constraints", title: "Constraints", text: "Fixed volume: 4 × 2 km and 3 × 45 min.", recall: "always" }] });
  await say("see you tomorrow");
  on("2026-12-31");
  assert.doesNotMatch(await essential(store), /Nothing said for/);
  on("2027-01-14");
  assert.match(await essential(store), /Nothing said for 21 days/);
  const id = await say("I am back");
  assert.match(await turn(store, { id, at: (await store.now()).toISOString() }), /Nothing said for 21 days/);
  assert.doesNotMatch(await essential(store), /Nothing said for/);
});

test("five years of data still fit in a hook, with the essentials", async () => {
  const { store, say } = await fakeStore();
  const long = "A rather long sentence on how the training is going, day after day. ".repeat(80);
  await save(store, {
    goals: [{ title: "Goal", text: long }],
    notes: [
      constraints,
      ...Array.from({ length: 12 }, (_, i) => ({ topic: "strategy", title: `Strategy ${i}`, text: long, recall: "always" as const })),
      ...Array.from({ length: 60 }, (_, i) => ({ topic: "summary", title: `Month ${i}`, text: long, recall: (i < 20 ? "session" : "search") as "session" })),
    ],
    labels: [{ kind: "measure", name: "load", unit: "kg", daily: "max" }, ...Array.from({ length: 200 }, (_, i) => ({ kind: "exercise", name: `exercise number ${i}` }))],
  });
  const planned = Array.from({ length: 1860 }, (_, i) => ({ ...run(addDays("2021-12-25", i)), how: long }));
  await save(store, { moments: planned });
  for (let i = 0; i < 1800; i += 100)
    await save(store, {
      moments: Array.from({ length: 100 }, (_, j) => ({ meal: "meal", title: "Meal", day: addDays("2021-12-25", i + j), text: long })),
    });
  for (let i = 0; i < 40; i++) await say(long);

  const started = performance.now();
  const text = await essential(store);
  assert.ok(performance.now() - started < 1000, "context must stay fast");
  assert.ok(text.length <= HOOK_LIMIT, `${text.length} characters`);
  assert.match(text, /Fixed volume: 4 × 2 km and 3 × 45 min\./);
  assert.match(text, /## Today\n- \[moment/);
  assert.match(text, /## Tomorrow\n- \[moment/);
  assert.match(text, /more: show note \d+/);
  assert.match(text, /`context` with `more`/);
  for (const limit of [HOOK_LIMIT, 25_000]) assert.ok((await more(store, limit)).length <= limit);
});

test("the coach is told the person's language at the start and with every message", async () => {
  const { store, say } = await fakeStore();
  assert.equal((await store.person()).language, "fr", "French unless the person chooses otherwise");
  assert.match(await essential(store), /Speak French/);
  await save(store, { person: { language: "en" } });
  assert.match(await essential(store), /Speak English/);
  assert.match(await turn(store, { id: await say("hello"), at: store.now().toISOString() }), /Speak English/);
  await assert.rejects(() => save(store, { person: { language: "xx" as never } }), /person\.language/);
});
