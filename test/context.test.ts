import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK_LIMIT, essential, more, turn } from "../src/server/coach/context.ts";
import { save } from "../src/server/memory/save.ts";
import { addDays } from "../src/server/time.ts";
import { fakeStore } from "./helpers.ts";

const run = (start: string) => ({ title: "Run 10 km", type: "run", start, silence: "done" as const, content: "Easy pace" });
const constraints = { kind: "constraints", title: "Constraints", body: "Fixed volume: 4 × 2 km and 3 × 45 min.", load: "always" as const };

test("a first start asks for the setup and knows the date", async () => {
  const text = await essential((await fakeStore()).store);
  assert.match(text, /Thursday,? 24 December 2026, 10:00/);
  assert.match(text, /FIRST MEETING/);
});

test("today, tomorrow and the constraints are there", async () => {
  const { store } = await fakeStore();
  await save(store, { person: { name: "Alex" }, documents: [constraints], planned: [run("2026-12-24"), { ...run("2026-12-25"), title: "Strength B" }, run("2027-01-02")] });
  const text = await essential(store);
  assert.match(text, /Coach context for Alex/);
  assert.match(text, /## Today\n- \[planned 1\].*Run 10 km \(planned\)\nEasy pace/);
  assert.match(text, /## Tomorrow\n- \[planned 2\].*Strength B/);
  assert.match(text, /Fixed volume: 4 × 2 km/);
  assert.doesNotMatch(text, /FIRST MEETING|program ends/);
});

test("a program about to run out and a review due are announced", async () => {
  const { store } = await fakeStore();
  await save(store, {
    documents: [constraints, { kind: "strategy", title: "Less leg volume", body: "…", load: "session", review_on: "2026-12-20" }],
    planned: [run("2026-12-27")],
  });
  const text = await essential(store);
  assert.match(text, /last planned item is on Sunday,? 27 December/);
  assert.match(text, /Review to do: "Less leg volume"/);
});

test("a far-off race does not hide that the program runs out", async () => {
  const { store } = await fakeStore();
  await save(store, { documents: [constraints], planned: [run("2026-12-25"), run("2027-04-11")] });
  assert.match(await essential(store), /last planned item is on Friday,? 25 December/);
  await save(store, { planned: [run("2027-01-02")] });
  assert.doesNotMatch(await essential(store), /program ends/);
});

test("a long silence is noticed when starting and when a conversation resumes", async () => {
  const { store, say, on } = await fakeStore();
  await save(store, { documents: [constraints] });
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
    documents: [
      constraints,
      { kind: "goal", title: "Goal", body: long, load: "always" },
      ...Array.from({ length: 12 }, (_, i) => ({ kind: "strategy", title: `Strategy ${i}`, body: long, load: "always" as const })),
      ...Array.from({ length: 60 }, (_, i) => ({ kind: "summary", title: `Month ${i}`, body: long, load: (i < 20 ? "session" : "search") as "session" })),
    ],
    measures: Array.from({ length: 200 }, (_, i) => ({ name: "load", subject: `exercise number ${i}`, unit: "kg", daily: "max" as const })),
  });
  const planned = Array.from({ length: 1860 }, (_, i) => ({ ...run(addDays("2021-12-25", i)), content: long }));
  await save(store, { planned });
  for (let i = 0; i < 1800; i += 100)
    await save(store, {
      entries: Array.from({ length: 100 }, (_, j) => ({ type: "meal", title: "Meal", day: addDays("2021-12-25", i + j), text: long })),
    });
  for (let i = 0; i < 40; i++) await say(long);

  const started = performance.now();
  const text = await essential(store);
  assert.ok(performance.now() - started < 1000, "context must stay fast");
  assert.ok(text.length <= HOOK_LIMIT, `${text.length} characters`);
  assert.match(text, /Fixed volume: 4 × 2 km and 3 × 45 min\./);
  assert.match(text, /## Today\n- \[planned/);
  assert.match(text, /## Tomorrow\n- \[planned/);
  assert.match(text, /more: show document 2/);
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
