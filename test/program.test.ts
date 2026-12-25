import assert from "node:assert/strict";
import { test } from "node:test";
import { exportArchive, restoreArchive } from "../src/server/archive.ts";
import { more } from "../src/server/context.ts";
import { program } from "../src/server/program.ts";
import { fakeStore } from "./helpers.ts";

const first = { title: "Force", summary: "Three a week", from: "2026-12-28", sessions: [{ title: "Upper", days: [1], content: "- Pull-ups: 4 × 6" }, { title: "Easy run", when: "Whenever" }] };

test("a program can be nearly nothing, or something nobody thought of", async () => {
  const { store } = await fakeStore();
  assert.equal(await program(store), null);
  await assert.rejects(() => store.save({ program: { summary: "No title" } }), /needs a title/);
  await store.save({ program: { title: "Whatever comes" } });
  assert.equal((await program(store))!.sessions, undefined);
  const blocks = [{ type: "table", title: "Moon days", columns: ["Moon", "Do"], rows: [["full", "handstands"]] }, { type: "list", title: "Rules", items: ["Barefoot"] }] as const;
  await store.save({ program: { why: "You follow the moon.", blocks: blocks.map((b) => ({ ...b })) as never } });
  assert.match(await more(store), /Program agreed\nWhatever comes[\s\S]*Moon \| Do; full \| handstands[\s\S]*You follow the moon/);
});

test("only the given parts change, with a reason, and sending again changes nothing", async () => {
  const { store, on } = await fakeStore();
  await store.save({ program: { ...first, why: "Ignored: nothing changed yet" } });
  assert.deepEqual((await program(store))!.changes, []);
  on("2027-01-05");
  await assert.rejects(() => store.save({ program: { sessions: [] } }), /Say why/);
  const change = { program: { why: "Your knee.", summary: null, sessions: [{ title: "Upper", days: [2] }] } };
  await store.save(change);
  await store.save(change);
  const now = (await program(store))!;
  assert.deepEqual([now.title, now.summary, now.from, now.sessions!.length], ["Force", undefined, "2026-12-28", 1]);
  assert.deepEqual(now.changes.map((c) => c.why), ["Your knee."]);
  await assert.rejects(() => store.save({ program: { why: "x", to: "2026-01-01" } }), /ends before/);
});

test("what was erased leaves the program and the traits for good, and copies carry both", async () => {
  const { store, database, everything, migrate: _ } = await fakeStore();
  await store.save({ program: { title: "Secret plan" }, traits: [{ name: "Secret", value: "scar" }, { name: "Hand", value: "left", topic: "Body" }] });
  await store.save({ program: { title: "Plan", why: "Renamed.", purge_history: true }, traits: [{ name: "secret", value: null }] });
  assert.doesNotMatch(await everything(), /Secret|scar/);
  const copy = Buffer.from(await new Response(exportArchive(database)).arrayBuffer());
  const empty = await fakeStore();
  await restoreArchive(empty.database, copy);
  assert.equal((await program(empty.store))!.title, "Plan");
  assert.equal((await empty.store.traits())[0]!.value, "left");
});

test("any fact has a place, one value per name, and the person's word wins", async () => {
  const { store } = await fakeStore();
  await store.save({ traits: [{ name: "Main forte", value: "droite", topic: "corps" }] });
  await store.save({ traits: [{ name: "main FORTE", value: "gauche" }] });
  const [trait, ...others] = await store.traits();
  assert.deepEqual([trait!.value, trait!.topic, others.length], ["gauche", "corps", 0]);
  await store.save({ traits: [{ name: "Main forte", value: "les deux" }] }, "person");
  for (const value of ["gauche", null]) await assert.rejects(() => store.save({ traits: [{ name: "Main forte", value }] }), /themselves.*"was": "les deux"/);
  await store.save({ traits: [{ name: "Main forte", value: "gauche", was: "les deux" }] });
  assert.match(await more(store), /corps \/ Main forte: gauche/);
  await assert.rejects(() => store.save({ traits: [{ name: "Unknown", value: null }] }), /Nothing is known/);
});

test("a long program says where the rest is", async () => {
  const { store } = await fakeStore();
  await store.save({ program: { title: "Long", blocks: [{ type: "text", title: "Notes", body: "word ".repeat(5000) }] }, documents: [{ kind: "portrait", title: "Portrait", body: "Climber", load: "session" }] });
  const text = await more(store, 9000);
  assert.ok(text.length <= 9000);
  assert.match(text, /more: list program/);
  assert.match(text, /Climber/);
});
