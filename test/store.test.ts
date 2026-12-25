import assert from "node:assert/strict";
import { test } from "node:test";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { JPEG, fakeStore } from "./helpers.ts";

const session = (start: string, more = {}) => ({ title: "Run", type: "run", start, silence: "done" as const, ...more });

test("silence means done for a session and unknown for food", async () => {
  const { store, on } = await fakeStore();
  await save(store, { planned: [session("2026-12-24"), { title: "Meals of the day", type: "nutrition", start: "2026-12-24", silence: "unknown" }] });
  const states = async () => (await store.planned("2026-12-24", "2026-12-24")).map((p) => p.state);
  assert.deepEqual(await states(), ["planned", "planned"]);
  on("2026-12-25");
  assert.deepEqual(await states(), ["supposed", "unknown"]);
});

test("the day ends at midnight in the person's time zone", async () => {
  const { store, on } = await fakeStore();
  await save(store, { planned: [session("2026-12-24")] });
  on("2026-12-24", "22:59");
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "planned");
  on("2026-12-24", "23:01");
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "supposed");
});

test("a session planned for the week is not supposed before the week ends", async () => {
  const { store, on } = await fakeStore();
  await save(store, { planned: [session("2026-12-21", { end: "2026-12-27" })] });
  on("2026-12-27");
  assert.equal((await store.planned("2026-12-21", "2026-12-27"))[0]!.state, "planned");
  on("2026-12-28");
  assert.equal((await store.planned("2026-12-21", "2026-12-27"))[0]!.state, "supposed");
});

test("what the person says wins over silence, even three weeks later", async () => {
  const { store, on, ids } = await fakeStore();
  const [told, missed] = ids(await save(store, { planned: [session("2026-12-24"), session("2026-12-25")] }), "planned");
  on("2027-01-15");
  await save(store, { planned: [{ id: missed!, said: "not_done" }] });
  await save(store, { entries: [{ type: "run", title: "10 km", day: "2026-12-24", planned_id: told! }] });
  assert.deepEqual((await store.planned("2026-12-24", "2026-12-25")).map((p) => p.state), ["confirmed", "not_done"]);
  // A note about a missed session does not turn it into a done one. Saying so does.
  const note = await save(store, { entries: [{ type: "note", title: "Knee", day: "2026-12-25", planned_id: missed! }] });
  assert.deepEqual(note.still_missed, [missed]);
  assert.equal((await store.planned("2026-12-25", "2026-12-25"))[0]!.state, "not_done");
  await save(store, { planned: [{ id: missed!, said: null }], entries: [{ type: "run", title: "Done after all", day: "2026-12-25", planned_id: missed! }] });
  assert.equal((await store.planned("2026-12-25", "2026-12-25"))[0]!.state, "confirmed");
});

test("explaining a missed session keeps it missed", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { planned: [session("2026-12-24")] }), "planned");
  await save(store, {
    entries: [{ type: "note", title: "Sore knee", planned_id: id! }],
    planned: [{ id: id!, said: "not_done" }],
  });
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "not_done");
});

test("moving a session to tomorrow moves the whole day", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { planned: [session("2026-12-24")] }), "planned");
  await save(store, { planned: [{ id: id!, start: "2026-12-25" }] });
  assert.deepEqual((await store.planned("2026-12-01", "2026-12-31")).map((p) => [p.start, p.end]), [["2026-12-25", "2026-12-25"]]);
});

test("a weekly session is planned for several weeks at once, then changed at once", async () => {
  const { store, ids } = await fakeStore();
  const saved = ids(await save(store, { planned: [session("2026-12-28", { repeat_weeks: 3 })] }), "planned");
  assert.deepEqual((await store.planned("2026-12-01", "2027-12-31")).map((p) => p.start), ["2026-12-28", "2027-01-04", "2027-01-11"]);
  await save(store, { planned: [{ ids: saved.slice(1), content: "6 × 3 min" }] });
  assert.deepEqual((await store.planned("2026-12-01", "2027-12-31")).map((p) => p.content), ["", "6 × 3 min", "6 × 3 min"]);
});

test("a save is all or nothing", async () => {
  const { store, say } = await fakeStore();
  const m = await say("10 km this morning");
  await assert.rejects(
    () => save(store, { messages: [m], entries: [{ type: "run", title: "10 km" }, { type: "run", title: "x", planned_id: 99 }] }),
    /99 does not exist/,
  );
  assert.equal((await store.entries("2026-01-01", "2026-12-31")).length, 0);
  assert.deepEqual((await store.pending()).map((p) => p.id), [m]);
});

test("an unknown measure is refused and close ones are suggested", async () => {
  const { store } = await fakeStore();
  await save(store, { measures: [{ name: "charge", subject: "développé couché", unit: "kg", daily: "max", aliases: ["bench"] }] });
  await assert.rejects(
    () => save(store, { entries: [{ type: "strength", title: "Session", measures: [{ name: "charge", subject: "developpe incline", value: 40 }] }] }),
    /charge \/ développé couché/,
  );
  // Accents, case and aliases all lead to the same measure.
  for (const subject of ["Developpe Couche", "BENCH"])
    await save(store, { entries: [{ type: "strength", title: "Session", measures: [{ name: "Charge", subject, value: 60 }] }] });
  assert.equal((await store.measures()).length, 1);
});

test("a measure keeps one unit, and duplicates can be merged", async () => {
  const { store } = await fakeStore();
  await save(store, { measures: [{ name: "weight", unit: "kg", daily: "mean" }, { name: "body mass", unit: "kg", daily: "mean" }] });
  await assert.rejects(() => save(store, { measures: [{ name: "Weight", unit: "lb" }] }), /already followed in "kg"/);
  await save(store, { entries: [{ type: "measurement", title: "Weigh-in", measures: [{ name: "body mass", value: 78 }] }] });
  const [mass, weight] = await store.measures();
  await save(store, { merge_measures: [{ from: mass!.id, into: weight!.id }] });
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
  await save(store, { messages: [a!], entries: [{ type: "run", title: "10 km" }], nothing: [b!] });
  assert.deepEqual((await store.pending()).map((m) => m.id), [c]);
  assert.deepEqual(await store.pending("s1"), []);
});

test("scheduled prompts are never taken for the person's words", async () => {
  const { store } = await fakeStore();
  await store.addMessage({ uid: "scheduled-1", session: "s", text: "[scheduled task] review", source: "scheduled" });
  assert.deepEqual(await store.pending(), []);
  assert.deepEqual(await store.search({ query: "review" }), []);
});

test("a correction replaces the entry and keeps its links", async () => {
  const { store, say, ids } = await fakeStore();
  const [p] = ids(await save(store, { planned: [session("2026-12-24")] }), "planned");
  const [first] = ids(await save(store, { messages: [await say("12 km")], entries: [{ type: "run", title: "12 km", planned_id: p! }] }), "entries");
  const [second] = ids(await save(store, { messages: [await say("no, 10")], entries: [{ type: "run", title: "10 km", replaces: first! }] }), "entries");
  assert.deepEqual((await store.entries("2026-12-24", "2026-12-24")).map((e) => e.title), ["10 km"]);
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "confirmed");
  assert.equal(((await show(store, "entry", second!)).said as unknown[]).length, 2);
  await assert.rejects(() => save(store, { entries: [{ type: "run", title: "x", replaces: first! }] }), /already replaced/);
});

test("documents keep their versions and who wrote them", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { documents: [{ kind: "constraints", title: "Constraints", body: "4 × 2 km", load: "always" }] }), "documents");
  await save(store, { documents: [{ id: id!, body: "3 × 2 km" }] }, "person");
  await save(store, { documents: [{ id: id!, review_on: "2027-01-10" }] });
  const doc = (await store.documents())[0]!;
  assert.deepEqual([doc.body, doc.author, doc.review_on], ["3 × 2 km", "person", "2027-01-10"]);
  assert.equal(((await show(store, "document", id!)).versions as unknown[]).length, 2);
});

test("search ignores accents and filters by period", async () => {
  const { store } = await fakeStore();
  await save(store, {
    entries: [
      { type: "run", title: "Fasted run", day: "2024-03-02", text: "knee sensitive downhill, déjà vu" },
      { type: "run", title: "Easy run", day: "2026-12-20" },
    ],
  });
  assert.deepEqual((await store.search({ query: "KNEE deja" })).map((h) => h.day), ["2024-03-02"]);
  assert.deepEqual((await store.search({ query: "run", from: "2026-01-01" })).map((h) => h.day), ["2026-12-20"]);
  assert.deepEqual(await store.search({ query: `"'*` }), []);
});

test("forgetting leaves the words nowhere in the database", async () => {
  const { store, say, ids, everything } = await fakeStore();
  const m = await say("unspeakable knee");
  const saved = await save(store, {
    messages: [m],
    entries: [{ type: "note", title: "unspeakable", text: "unspeakable detail" }],
    documents: [{ kind: "knowledge", title: "What I know", body: "Careful with the knee", load: "session" }],
  });
  const [first] = ids(saved, "entries");
  const [second] = ids(await save(store, { entries: [{ type: "note", title: "unspeakable again", replaces: first! }] }), "entries");
  const photo = await store.addPhoto(JPEG);
  await save(store, { photos: [{ id: photo.id, entry_id: second! }] });

  const result = await forget(store, { entries: [second!] });

  assert.deepEqual(result.documents_to_rewrite.map((d) => d.title), ["What I know"]);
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
  const request = { messages: [m], entries: [{ type: "run", title: "10 km" }] };
  const first = await save(store, request);
  const again = await save(store, request);
  assert.deepEqual([again.entries, again.already_saved], [first.entries, true]);
  await assert.rejects(() => save(store, { messages: [m], entries: [{ type: "run", title: "Ten kilometers" }] }), /already gave entry 1 "10 km"/);
  assert.equal((await store.entries("2026-12-24", "2026-12-24")).length, 1);
  on("2026-12-31");
  await save(store, { entries: [{ type: "run", title: "10 km" }] });
  await save(store, { entries: [{ type: "run", title: "10 km", time: "18:00" }] });
  assert.equal((await store.entries("2026-12-31", "2026-12-31")).length, 2);
});

test("a session cannot be missed and counted at once", async () => {
  const { store, ids } = await fakeStore();
  await save(store, { measures: [{ name: "distance", unit: "km", daily: "sum" }, { name: "pain", unit: "/10", daily: "max" }] });
  const [id] = ids(await save(store, { planned: [session("2026-12-24", { measures: [{ name: "distance", value: 10 }] })] }), "planned");
  const [entry] = ids(await save(store, { entries: [{ type: "run", title: "10 km", planned_id: id!, measures: [{ name: "distance", value: 10 }] }] }), "entries");
  await assert.rejects(() => save(store, { planned: [{ id: id!, said: "not_done" }] }), /Contradiction/);
  await save(store, {
    planned: [{ id: id!, said: "not_done" }],
    entries: [{ type: "note", title: "Knee", replaces: entry!, measures: [{ name: "pain", value: 4 }] }],
  });
  assert.equal((await store.planned("2026-12-24", "2026-12-24"))[0]!.state, "not_done");
});

test("the coach cannot write over the person's own correction without reading it", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, { documents: [{ kind: "constraints", title: "Constraints", body: "4 × 2 km", load: "always" }] }), "documents");
  await save(store, { documents: [{ id: id!, body: "3 × 2 km" }] }, "person");
  await assert.rejects(() => save(store, { documents: [{ id: id!, body: "4 × 2 km, 2 strength" }] }), /"read_version": 2[\s\S]*3 × 2 km/);
  await save(store, { documents: [{ id: id!, body: "3 × 2 km, 2 strength", read_version: 2 }] });
  await save(store, { documents: [{ id: id!, body: "3 × 2 km, 1 strength" }] });
  assert.equal((await store.documents())[0]!.body, "3 × 2 km, 1 strength");
});

test("a mistake names the field to fix", async () => {
  const { store } = await fakeStore();
  const { silence: _, ...incomplete } = session("2026-12-24");
  await assert.rejects(() => save(store, { planned: [incomplete as never] }), /planned\[0\]\.silence/);
  await assert.rejects(() => save(store, { planned: [{ id: 1, said: "yes" as never }] }), /planned\[0\]\.said/);
  await assert.rejects(() => save(store, { documents: [{ kind: "k", title: "t", body: "b" } as never] }), /documents\[0\]\.load/);
  await assert.rejects(() => save(store, { measures: [{ name: "weight", unit: "kg" }] }), /daily/);
});

test("forgetting says what may still repeat the fact, and a rewrite erases the old version", async () => {
  const { store, say, ids, everything } = await fakeStore();
  const [p] = ids(await save(store, { planned: [session("2026-12-23")] }), "planned");
  const saved = await save(store, {
    messages: [await say("secretword")],
    entries: [{ type: "note", title: "A", planned_id: p! }, { type: "note", title: "B" }],
    documents: [{ kind: "knowledge", title: "Knowledge", body: "secretword", load: "session" }],
  });
  const [a, b] = ids(saved, "entries");
  const result = await forget(store, { entries: [a!] });
  assert.deepEqual(result.from_the_same_words.map((r) => r.id), [b]);
  assert.deepEqual(result.planned_to_settle, [p]);
  await save(store, { documents: [{ id: ids(saved, "documents")[0]!, body: "nothing" }] }, "person");
  assert.doesNotMatch(await everything(), /secretword/);
});
