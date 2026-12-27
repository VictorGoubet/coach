import assert from "node:assert/strict";
import { test } from "node:test";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { momentPage } from "../src/server/page/moment.ts";
import { JPEG, fakeStore } from "./helpers.ts";

test("silence means done for a session and unknown for food", async () => {
  const { store, on } = await fakeStore();
  await save(store, { moments: [
    { activity: "run", title: "Run", day: "2026-12-24", status: "planned" },
    { meal: "nutrition", title: "Meals of the day", day: "2026-12-24", status: "planned" },
  ] });
  const states = async () => (await store.planned("2026-12-24", "2026-12-24")).map((p) => p.state);
  assert.deepEqual(await states(), ["planned", "planned"]);
  on("2026-12-25");
  assert.deepEqual(await states(), ["assumed", "unknown"]);
});

test("the day ends at midnight in the person's time zone", async () => {
  const { store, on } = await fakeStore();
  await save(store, { moments: [{ activity: "run", title: "Run", day: "2026-12-24", status: "planned" }] });
  on("2026-12-24", "22:59");
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "planned");
  on("2026-12-24", "23:01");
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "assumed");
});

test("a session planned for the week is not supposed before the week ends", async () => {
  const { store, on } = await fakeStore();
  await save(store, { moments: [{ activity: "run", title: "Run", start: "2026-12-21", end: "2026-12-27", status: "planned" }] });
  on("2026-12-27");
  assert.equal((await store.planned("2026-12-21", "2026-12-27"))[0]!.state, "planned");
  on("2026-12-28");
  assert.equal((await store.planned("2026-12-21", "2026-12-27"))[0]!.state, "assumed");
});

test("what the person says wins over silence, even three weeks later", async () => {
  const { store, on, ids } = await fakeStore();
  const [told, missed] = ids(await save(store, { moments: [
    { activity: "run", title: "Run", day: "2026-12-24", status: "planned" },
    { activity: "run", title: "Run", day: "2026-12-25" },
  ] }), "moments");
  on("2027-01-15");
  await save(store, { moments: [{ id: missed!, status: "missed" }] });
  await save(store, { moments: [{ id: told!, text: "10 km", status: "done", day: "2026-12-24" }] });
  assert.deepEqual((await store.planned("2026-12-24", "2026-12-25")).map((p) => p.state), ["done", "missed"]);
  await save(store, { moments: [{ id: missed!, text: "Done after all", status: "done", day: "2026-12-25" }] });
  assert.equal((await store.planned("2026-12-25", "2026-12-25"))[0]!.state, "done");
});

test("explaining a missed session keeps it missed", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { moments: [{ activity: "run", title: "Run", day: "2026-12-24", status: "planned" }] }), "moments");
  await save(store, { moments: [{ id: id!, text: "Sore knee", status: "done" }, { id: id!, status: "missed" }] });
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "missed");
});

test("moving a session to tomorrow moves the whole day", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { moments: [{ activity: "run", title: "Run", day: "2026-12-24", status: "planned" }] }), "moments");
  await save(store, { moments: [{ id: id!, start: "2026-12-25" }] });
  assert.deepEqual((await store.planned("2026-12-01", "2026-12-31")).map((p) => [p.start, p.end]), [["2026-12-25", "2026-12-25"]]);
});

test("a weekly session is planned for several weeks at once, then changed at once", async () => {
  const { store, ids } = await fakeStore();
  const saved = ids(await save(store, { moments: [{ activity: "run", title: "Run", day: "2026-12-28", repeat_weeks: 3 }] }), "moments");
  assert.deepEqual((await store.planned("2026-12-01", "2027-12-31")).map((p) => p.start), ["2026-12-28", "2027-01-04", "2027-01-11"]);
  await save(store, { moments: [{ ids: saved.slice(1), how: "6 × 3 min" }] });
  assert.deepEqual((await store.planned("2026-12-01", "2027-12-31")).map((p) => p.content), ["", "6 × 3 min", "6 × 3 min"]);
});

test("a save is all or nothing", async () => {
  const { store, say } = await fakeStore();
  const m = await say("10 km this morning");
  await assert.rejects(
    () => save(store, { messages: [m], moments: [{ log: "run", title: "10 km" }, { id: 99, activity: "run", title: "x", status: "done" }] }),
    /99 does not exist/,
  );
  assert.equal((await store.entries("2026-01-01", "2026-12-31")).length, 0);
  assert.deepEqual((await store.pending()).map((p) => p.id), [m]);
});

test("an unknown measure is refused and close ones are suggested", async () => {
  const { store } = await fakeStore();
  await save(store, { labels: [
    { kind: "measure", name: "charge", unit: "kg", daily: "max" },
    { kind: "exercise", name: "développé couché" },
    { kind: "exercise", name: "développé couché", also: ["bench"] },
  ] });
  await assert.rejects(
    () => save(store, { moments: [{ log: "strength", title: "Session", figures: { "charge max": 40 } }] }),
    /Close measures: charge/,
  );
  // Accents, case and aliases all lead to the same measure.
  for (const exercise of ["Developpe Couche", "BENCH"])
    await save(store, { moments: [{ activity: "strength", title: "Session", of: { [exercise]: { Charge: 60 } } }] });
  assert.equal((await store.measures()).length, 1);
});

test("a measure keeps one unit, and duplicates can be merged", async () => {
  const { store } = await fakeStore();
  await save(store, { labels: [{ kind: "measure", name: "weight", unit: "kg", daily: "mean" }, { kind: "measure", name: "body mass", unit: "kg", daily: "mean" }] });
  await assert.rejects(() => save(store, { labels: [{ kind: "measure", name: "Weight", unit: "lb" }] }), /already followed in "kg"/);
  await save(store, { moments: [{ log: "measurement", title: "Weigh-in", figures: { "body mass": 78 } }] });
  const [, weight] = await store.measures();
  await save(store, { labels: [{ kind: "measure", name: "weight", merge: ["body mass"] }] });
  assert.equal((await store.entries("2026-12-24", "2026-12-24"))[0]!.measures[0]!.name, "weight");
  assert.equal((await store.findMeasure("body mass")).id, weight!.id);
});

test("the same message sent twice is kept once, word for word", async () => {
  const { store } = await fakeStore();
  const text = `I've done "10 k" 💪\n\\ déjà; DROP TABLE entry;--`;
  const first = await store.addMessage({ uid: "same-uid", session: "s", text });
  assert.deepEqual(await store.addMessage({ uid: "same-uid", session: "s", text }), first);
  assert.deepEqual((await store.pending()).map((m) => m.text), [text]);
});

test("messages leave the waiting list once handled or judged empty", async () => {
  const { store, say } = await fakeStore();
  const [a, b, c] = [await say("10 km"), await say("thanks"), await say("another session", "s2")];
  await save(store, { messages: [a!], nothing: [b!], moments: [{ log: "run", title: "10 km" }] });
  assert.deepEqual((await store.pending()).map((m) => m.id), [c]);
  assert.deepEqual(await store.pending("s1"), []);
});

test("scheduled prompts are never taken for the person's words", async () => {
  const { store } = await fakeStore();
  await store.addMessage({ uid: "scheduled-1", session: "s", text: "[scheduled task] review", source: "scheduled" });
  assert.deepEqual(await store.pending(), []);
  assert.deepEqual(await store.search({ query: "review" }), []);
});

test("a correction changes what was noted and keeps its links", async () => {
  const { store, say, ids } = await fakeStore();
  const [run] = ids(await save(store, { moments: [{ activity: "run", title: "Run", day: "2026-12-24", status: "planned" }] }), "moments");
  await save(store, { messages: [await say("12 km")], moments: [{ id: run!, status: "done", text: "12 km" }] });
  await save(store, { messages: [await say("no, 10")], moments: [{ id: run!, text: "10 km" }] });
  assert.deepEqual((await store.entries("2026-12-24", "2026-12-24")).map((e) => e.text), ["10 km"]);
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "done");
  assert.deepEqual((await momentPage(store, run!)).told!.words.map((w) => w.text), ["12 km", "no, 10"]);
});

test("documents keep their versions and who wrote them", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { notes: [{ topic: "constraints", title: "Constraints", text: "4 × 2 km", recall: "always" }] }), "notes");
  await save(store, { notes: [{ id: id!, text: "3 × 2 km" }] }, "person");
  await save(store, { notes: [{ id: id!, back_on: "2027-01-10" }] });
  const doc = (await store.documents())[0]!;
  assert.deepEqual([doc.body, doc.author, doc.review_on], ["3 × 2 km", "person", "2027-01-10"]);
  assert.equal(((await show(store, "note", id!)).versions as unknown[]).length, 2);
});

test("search ignores accents and filters by period", async () => {
  const { store } = await fakeStore();
  await save(store, { moments: [
    { log: "run", title: "Fasted run", text: "knee sensitive downhill, déjà vu", day: "2024-03-02" },
    { log: "run", title: "Easy run", day: "2026-12-20" },
  ] });
  assert.deepEqual((await store.search({ query: "KNEE deja" })).map((h) => h.day), ["2024-03-02"]);
  assert.deepEqual((await store.search({ query: "run", from: "2026-01-01" })).map((h) => h.day), ["2026-12-20"]);
  assert.deepEqual(await store.search({ query: `"'*` }), []);
});

test("forgetting leaves the words nowhere in the database", async () => {
  const { store, say, ids, everything } = await fakeStore();
  const m = await say("unspeakable knee");
  const saved = await save(store, {
    messages: [m],
    moments: [{ log: "note", title: "unspeakable", text: "unspeakable detail" }],
    notes: [{ topic: "knowledge", title: "What I know", text: "Careful with the knee", recall: "session" }],
  });
  const [first] = ids(saved, "moments");
  const [second] = ids(await save(store, { moments: [{ id: first!, log: "note", title: "unspeakable again", text: "", status: "done" }] }), "moments");
  const photo = await store.addPhoto(JPEG);
  await save(store, { photos: [{ id: photo.id, moment: photo.id }] });

  const result = await forget(store, { moments: [second!] });

  assert.deepEqual(result.notes_to_rewrite.map((d: { title: string }) => d.title), ["What I know"]);
  assert.deepEqual(await store.search({ query: "unspeakable" }), []);
  assert.deepEqual(await store.photos(), []);
  assert.doesNotMatch(await everything(), /unspeakable/);
});

test("only real images are accepted", async () => {
  const { store } = await fakeStore();
  await assert.rejects(() => store.addPhoto(new TextEncoder().encode("<svg onload=alert(1)>")), /JPEG, PNG or WebP/);
  assert.equal((await store.addPhoto(JPEG)).day, "2026-12-24");
});

test("a save sent again after a lost answer counts once, even worded differently", async () => {
  const { store, say, on } = await fakeStore();
  const m = await say("10 km");
  const request = { messages: [m], moments: [{ activity: "run", title: "10 km" }] };
  const first = await save(store, request);
  const again = await save(store, request);
  assert.deepEqual([again.moments, again.already_saved], [first.moments, true]);
  await assert.rejects(() => save(store, { messages: [m], moments: [{ log: "run", title: "Ten kilometers" }] }), /already gave moment 1 "10 km"/);
  assert.equal((await store.entries("2026-12-24", "2026-12-24")).length, 1);
  on("2026-12-31");
  await save(store, { moments: [{ log: "run", title: "10 km" }] });
  await save(store, { moments: [{ log: "run", title: "10 km", time: "18:00" }] });
  assert.equal((await store.entries("2026-12-31", "2026-12-31")).length, 2);
});

test("a session cannot be missed and counted at once", async () => {
  const { store, ids } = await fakeStore();
  await save(store, { labels: [{ kind: "measure", name: "distance", unit: "km", daily: "sum" }, { kind: "measure", name: "pain", unit: "/10", daily: "max" }] });
  const [id] = ids(await save(store, { moments: [{ activity: "run", title: "Run", day: "2026-12-24", status: "planned", planned: { distance: 10 } }] }), "moments");
  await save(store, { moments: [{ id: id!, figures: { distance: 10 } }] });
  await assert.rejects(save(store, { moments: [{ id: id!, status: "missed" }] }), /Contradiction/);
  await save(store, { moments: [{ id: id!, status: "missed", figures: { distance: null } }, { log: "note", title: "Knee", figures: { pain: 4 } }] });
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "missed");
});

test("the coach cannot write over the person's own correction without reading it", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { notes: [{ topic: "constraints", title: "Constraints", text: "4 × 2 km", recall: "always" }] }), "notes");
  await save(store, { notes: [{ id: id!, text: "3 × 2 km" }] }, "person");
  await assert.rejects(() => save(store, { notes: [{ id: id!, text: "4 × 2 km, 2 strength" }] }), /"read": \d+[\s\S]*3 × 2 km/);
  await save(store, { notes: [{ id: id!, text: "3 × 2 km, 2 strength", read: (await show(store, "note", id!)).read as number }] });
  await save(store, { notes: [{ id: id!, text: "3 × 2 km, 1 strength" }] });
  assert.equal((await store.documents())[0]!.body, "3 × 2 km, 1 strength");
});

test("a mistake names the field to fix", async () => {
  const { store } = await fakeStore();
  await assert.rejects(save(store, { moments: [{ title: "Run", day: "tomorrow" } as never] }), /moments\[0\]\.day/);
  await assert.rejects(save(store, { moments: [{ id: 1, status: "yes" as never }] }), /moments\[0\]\.status/);
  await assert.rejects(save(store, { notes: [{ topic: "k", title: "t", text: "b", recall: "never" as never }] }), /notes\[0\]\.recall/);
  await assert.rejects(save(store, { labels: [{ kind: "measure", name: "jumps", unit: "" }] }), /daily/);
});

test("forgetting says what may still repeat the fact, and a rewrite erases the old version", async () => {
  const { store, say, everything } = await fakeStore();
  const saved = await save(store, { messages: [await say("secretword")], moments: [{ log: "note", title: "A" }, { log: "note", title: "B" }], notes: [{ topic: "knowledge", title: "Knowledge", text: "secretword" }] });
  const [[a, b], [note]] = [saved.moments as number[], saved.notes as number[]];
  const result = await forget(store, { moments: [a!] });
  assert.deepEqual([result.from_the_same_words.map((r: { id: number }) => r.id), result.notes_to_rewrite.map((d: { id: number }) => d.id)], [[b], [note]]);
  await save(store, { notes: [{ id: note!, text: "nothing" }] }, "person");
  assert.doesNotMatch(await everything(), /secretword/);
});
