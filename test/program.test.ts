import assert from "node:assert/strict";
import { test } from "node:test";
import { essential, more, turn } from "../src/server/coach/context.ts";
import { exportArchive, restoreArchive } from "../src/server/data/archive.ts";
import { forget, save } from "./before.ts";
import { goalsOf, profile } from "../src/server/progress/profile.ts";
import { program } from "../src/server/training/program.ts";
import { fakeStore } from "./helpers.ts";

const first = { title: "Force", summary: "Three a week", from: "2026-12-28", sessions: [{ title: "Upper", days: [1], content: "- Pull-ups: 4 × 6" }, { title: "Easy run", when: "Whenever" }] };

test("a program can be nearly nothing, or something nobody thought of", async () => {
  const { store } = await fakeStore();
  assert.equal(await program(store), null);
  await assert.rejects(() => save(store, { program: { summary: "No title" } }), /needs a title/);
  await save(store, { program: { title: "Whatever comes" } });
  assert.equal((await program(store))!.sessions, undefined);
  const blocks = [{ type: "table", title: "Moon days", columns: ["Moon", "Do"], rows: [["full", "handstands"]] }, { type: "list", title: "Rules", items: ["Barefoot"] }] as const;
  await save(store, { program: { why: "You follow the moon.", blocks: blocks.map((b) => ({ ...b })) as never } });
  assert.match(await more(store), /Program agreed\nWhatever comes[\s\S]*Moon \| Do[\s\S]*full \| handstands/);
});

test("only the given parts change, with a reason, and sending again changes nothing", async () => {
  const { store, on } = await fakeStore();
  await save(store, { program: { ...first, why: "Ignored: nothing changed yet" } });
  assert.deepEqual((await program(store))!.changes, []);
  on("2027-01-05");
  await assert.rejects(() => save(store, { program: { sessions: [] } }), /Say why/);
  const change = { program: { why: "Your knee.", summary: null, sessions: [{ title: "Upper", days: [2] }] } };
  await save(store, change);
  await save(store, change);
  const now = (await program(store))!;
  assert.deepEqual([now.title, now.summary, now.from, now.sessions!.length], ["Force", undefined, "2026-12-28", 1]);
  assert.deepEqual(now.changes.map((c) => c.why), ["Your knee."]);
  await assert.rejects(() => save(store, { program: { why: "x", to: "2026-01-01" } }), /ends before/);
});

test("what was erased leaves the program and the traits for good, and copies carry both", async () => {
  const { store, database, everything } = await fakeStore();
  await save(store, { program: { title: "Secret plan" }, traits: [{ name: "Secret", value: "scar" }, { name: "Hand", value: "left", topic: "Body" }] });
  await save(store, { program: { title: "Plan", why: "Renamed.", purge_history: true }, });
  await forget(store, { documents: [(await store.traits()).find((x) => x.name === "Secret")!.id] });
  assert.doesNotMatch(await everything(), /Secret|scar/);
  const copy = Buffer.from(await new Response(exportArchive(database)).arrayBuffer());
  const empty = await fakeStore();
  await restoreArchive(empty.database, copy);
  assert.equal((await program(empty.store))!.title, "Plan");
  assert.equal((await empty.store.traits())[0]!.value, "left");
});

test("any fact has a place, one value per name, and the person's word wins", async () => {
  const { store } = await fakeStore();
  await save(store, { traits: [{ name: "Main forte", value: "droite", topic: "corps" }] });
  await save(store, { traits: [{ name: "main FORTE", value: "gauche" }] });
  const [trait, ...others] = await store.traits();
  assert.deepEqual([trait!.value, trait!.topic, others.length], ["gauche", "corps", 0]);
  await save(store, { traits: [{ name: "Main forte", value: "les deux" }] }, "person");
  for (const value of ["gauche", null]) await assert.rejects(() => save(store, { traits: [{ name: "Main forte", value }] }), /themselves[\s\S]*les deux/);
  await save(store, { traits: [{ name: "Main forte", value: "gauche", was: "les deux" }] });
  assert.match(await more(store), /corps \/ Main forte: gauche/);
  await assert.rejects(() => save(store, { traits: [{ name: "Unknown", value: null }] }), /Nothing is known/);
});

test("a long program says where the rest is", async () => {
  const { store } = await fakeStore();
  await save(store, { program: { title: "Long", blocks: [{ type: "text", title: "Notes", body: "word ".repeat(5000) }] }, documents: [{ kind: "portrait", title: "Portrait", body: "Climber", load: "session" }] });
  const text = await more(store, 9000);
  assert.ok(text.length <= 9000);
  assert.match(text, /more: list program/);
  assert.match(text, /Climber/);
});

test("what stands in groups is placed by hand, and the coach is told until it is", async () => {
  const { store } = await fakeStore();
  const saved = await save(store, { program: { title: "Loose", sessions: [{ title: "Run", days: [3], or_days: [4] }, { title: "Squat", days: [1], group: "Week A" }] }, documents: [{ kind: "goal", title: "Goal", body: "Finish smiling", load: "always" }] });
  assert.match(String(saved.to_do), /Nothing says which weeks[^:]*: "Squat" \(Week A\)\./);
  assert.match(await more(store), /Wednesday, can be Thursday/);
  const spoken = async () => (await essential(store)) + (await turn(store, { id: 1, at: "2026-12-24T09:00:00Z" }));
  assert.equal((await spoken()).match(/Nothing says which weeks/g)?.length, 2);
  await save(store, { planned: [{ title: "Squat", type: "gym", start: "2026-12-28", silence: "done" }] });
  assert.doesNotMatch(await spoken(), /Nothing says which weeks/);
  assert.equal((await goalsOf(store)).words[0]?.text, "Finish smiling");
});

test("a rhythm to keep is not a line to cross", async () => {
  const { store } = await fakeStore();
  await save(store, { measures: [{ name: "distance", unit: "km", daily: "sum" }], entries: [{ type: "run", title: "Run", measures: [{ name: "distance", value: 40 }] }], targets: [{ name: "distance", value: 30, per: "week" }] });
  const [goal] = (await profile(store)).goals;
  assert.deepEqual([goal!.now, goal!.so_far, goal!.value, goal!.progress], [10, 40, 30, null]);
  await save(store, { targets: [{ name: "distance", value: 27, max: 33, per: "week" }] });
  assert.match(await more(store), /between 27 and 33 km a week wanted, 10 on average over 4 weeks, 40 so far this week/);
  await assert.rejects(save(store, { targets: [{ name: "distance", value: 27, max: 20 }] }), /max above/);
});

test("a tool that sends its lists as text is understood", async () => {
  const { store } = await fakeStore();
  await save(store, { traits: JSON.stringify([{ name: "Hand", value: "left" }]), program: JSON.stringify({ title: "Base" }) } as never);
  assert.equal((await store.traits())[0]!.value, "left");
  assert.equal((await program(store))!.title, "Base");
  await assert.rejects(save(store, { traits: "[broken" } as never), /Invalid request/);
});
