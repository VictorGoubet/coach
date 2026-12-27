import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { essential, turn } from "../src/server/coach/context.ts";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { type Result, type Work, direction, judge, move } from "../src/server/progress/direction.ts";
import { profile } from "../src/server/progress/profile.ts";
import { stats } from "../src/server/progress/stats.ts";
import { addDays } from "../src/server/time.ts";
import { week } from "../src/server/training/session.ts";
import { fakeStore } from "./helpers.ts";

let t: Awaited<ReturnType<typeof fakeStore>>;
beforeEach(async () => (t = await fakeStore()));

const first = (saved: Record<string, unknown>) => t.ids(saved, "events")[0]!;
const TODAY = "2026-12-24";
const session = (start: string, end = start) => ({ title: "Séance", type: "sport", start, end, silence: "done" as const });
const states = async (from: string, to: string) => (await t.store.planned(from, to)).map((p) => p.state);

test("nobody waits for a session during a pause, even told afterwards, and it can still be done", async () => {
  await save(t.store, { planned: [session("2026-12-20"), session("2026-12-22"), session("2026-12-27"), { ...session("2026-12-27"), title: "Repas", silence: "unknown" as const }] });
  assert.deepEqual(await states("2026-12-20", "2026-12-22"), ["supposed", "supposed"]);
  const saved = await save(t.store, { events: [{ title: "Grippe", start: "2026-12-21", end: null, effect: "pause" }] });
  const id = first(saved);
  assert.deepEqual(await states("2026-12-20", "2026-12-27"), ["supposed", "paused", "paused", "planned"]);
  assert.equal((saved.sessions_during as object[]).length, 2);
  const [, during] = await t.store.planned("2026-12-20", "2026-12-22");
  await save(t.store, { planned: [{ id: during!.id, said: "confirmed" }], events: [{ id, end: "2026-12-24" }] });
  assert.deepEqual(await states("2026-12-22", "2026-12-27"), ["confirmed", "planned", "planned"]);
  await save(t.store, { events: [{ id, remove: true }] });
  assert.deepEqual(await t.store.events(), []);
});

test("a week that is only partly paused still expects its sessions", async () => {
  await save(t.store, { planned: [session("2026-12-21", "2026-12-27")], events: [{ title: "Week-end", start: "2026-12-26", end: "2026-12-27", effect: "pause" }] });
  assert.deepEqual(await states("2026-12-21", "2026-12-27"), ["planned"]);
});

test("an event changes field by field, and cannot end before it starts", async () => {
  const id = first(await save(t.store, { events: [{ title: "Mariage", start: "2027-02-20", effect: "adapt", ask_on: "2027-02-22" }] }));
  await save(t.store, { events: [{ id, start: "2027-02-27", note: "À Lyon" }] });
  assert.deepEqual((await t.store.events())[0], { id, title: "Mariage", type: "", start: "2027-02-27", end: "2027-02-27", effect: "adapt", feeling: null, note: "À Lyon", ask_on: "2027-02-22", ask: "", pain: null, about: "both" });
  await assert.rejects(save(t.store, { events: [{ id, end: "2027-02-01" }] }), /ends before/);
  await assert.rejects(save(t.store, { events: [{ title: "Sans effet" } as never] }));
});

test("the coach sees what comes, what goes on and what to ask", async () => {
  await save(t.store, { events: [
    { title: "Mariage", start: "2027-02-20", effect: "adapt" },
    { title: "Vacances", start: "2026-12-23", end: "2027-01-03", effect: "lighter", note: "Sans salle" },
    { title: "Déménagement", start: "2026-12-12", end: "2026-12-14", effect: "pause", ask_on: "2026-12-24" },
    { title: "Ancien", start: "2026-10-01", effect: "none" },
  ] });
  const text = await essential(t.store);
  assert.match(text, /Mariage: .*in 58 days/);
  assert.match(text, /Vacances: from .* going on now\. lighter sessions\. Sans salle/);
  assert.match(text, /To ask, once and lightly: how "Déménagement"/);
  assert.doesNotMatch(text, /Ancien/);
  assert.match(await turn(t.store, { id: 1, at: t.clock.now.toISOString() }), /In their life now: Vacances/);
});

test("feelings are kept with their day, and several low ones make a signal", async () => {
  const low = (start: string, title: string) => ({ title, start, effect: "none" as const, feeling: "low" as const });
  await save(t.store, { events: [low("2026-12-15", "Pas en forme"), low("2026-12-22", "Fatigue"), { title: "Peu d'énergie", start: "2026-12-25", effect: "lighter", feeling: "low", note: "Garde de nuit" }] });
  const before = await essential(t.store);
  assert.match(before, /How they felt[^#]*Pas en forme[^#]*Fatigue/);
  assert.match(before, /In their life[^#]*Peu d'énergie.*tomorrow\. Feels low\. lighter sessions\. Garde de nuit/);
  assert.doesNotMatch(before, /Felt low/);
  await save(t.store, { events: [low("2026-12-24", "Pas dormi")] });
  assert.match(await essential(t.store), /Felt low 3 times/);
});

test("a curve knows what was going on, but not every mood", async () => {
  await save(t.store, { measures: [{ name: "poids", unit: "kg", daily: "mean" }], entries: [{ type: "pesée", title: "Pesée", day: "2026-12-10", measures: [{ name: "poids", value: 80 }] }],
    events: [{ title: "Vacances", start: "2026-11-28", end: "2026-12-05", effect: "pause" }, { title: "Fatigue", start: "2026-12-06", effect: "none", feeling: "low" }] });
  const during = async (from: string) => (await stats(t.store, { name: "poids", agg: "mean", by: "day", from })).events;
  assert.deepEqual(await during("2026-12-01"), [{ title: "Vacances", start: "2026-11-28", end: "2026-12-05" }]);
  assert.deepEqual(await during("2026-12-07"), []);
});

test("a deleted event leaves no word behind", async () => {
  const message = await t.say("Je vais à Ouagadougou");
  const id = first(await save(t.store, { messages: [message], events: [{ title: "Ouagadougou", effect: "pause" }] }));
  assert.equal((await t.store.search({ query: "ouagadougou", kind: "event" })).length, 1);
  await forget(t.store, { events: [id], messages: [message] });
  assert.doesNotMatch(await t.everything(), /ouagadougou/i);
});

test("the other figures of a scale come with the body, and go with it", async () => {
  await save(t.store, { person: { born: "1995-01-01", sex: "male", height: 180 }, measures: [["poids", "kg"], ["masse grasse", "%"], ["eau corporelle", "%"], ["masse osseuse", "kg"]].map(([name, unit]) => ({ name: name!, unit: unit!, daily: "mean" as const })) });
  await save(t.store, { entries: [{ type: "pesée", title: "Balance", measures: [{ name: "poids", value: 78 }, { name: "masse grasse", value: 18 }, { name: "eau corporelle", value: 57.2 }, { name: "masse osseuse", value: 3.3 }] }] });
  const { body } = await profile(t.store);
  assert.deepEqual([body?.low, body?.high], [13, 23]);
  assert.deepEqual(body?.scale.map((x) => [x.key, x.value]), [["body_water", 57.2], ["bone_mass", 3.3]]);
  await save(t.store, { person: { body: false } });
  assert.equal((await profile(t.store)).body, null);
});

test("a change counts only when it stands out from the scatter", () => {
  const points = (values: number[], every = 7) => values.map((value, i) => ({ day: addDays("2026-11-01", i * every), value }));
  assert.equal(move(points([80, 79.4, 79.1, 78.4, 78]))?.way, -1);
  assert.equal(move(points([80, 78.5, 80.4, 78.9, 80.1]))?.way, 0);
  assert.equal(move(points([80, 80, 80, 80]))?.way, 0);
  assert.equal(move(points([80, 79, 78])), null, "too few");
  assert.equal(move(points([80, 79, 78, 77], 2)), null, "too short");
  assert.equal(move(points([19, 18.8, 18.6, 18.4]), 1)?.way, 0, "less than a scale can tell");
});

test("the verdict weighs what was done and what it gave", () => {
  const work = (done: number): Work => ({ basis: "plan", done, expected: 12, supposed: 0, dropped: 0 });
  const result = (way: 1 | 0 | -1): Result => ({ kind: "strength", way, guessed: false, up: [], flat: [], down: [] });
  const said = (w: Work | null, ...ways: (1 | 0 | -1)[]) => judge(w, ways.map(result))?.verdict;
  assert.equal(said(null), undefined);
  assert.equal(said(work(11)), "unmeasured", "sessions alone do not prove progress");
  assert.equal(said(work(6)), "holding");
  assert.equal(said(work(0)), "little");
  assert.equal(said(work(11), 1), "forward");
  assert.equal(said(work(11), 0), "stalled");
  assert.equal(said(work(11), 1, -1), "stalled");
  assert.equal(said(work(6), 0), "holding");
  assert.equal(said(work(0), 0), "little");
  assert.equal(said(work(11), -1), "away");
  assert.equal(said(null, 1), "forward");
  assert.equal(said({ ...work(4), expected: 4, dropped: 12 }), "little", "a plan emptied by arrangement is not a plan kept");
});

test("weight going down is good or bad depending on the goal, and a pause is not judged", async () => {
  const weights = [81, 80.4, 79.9, 79.2, 78.8];
  await save(t.store, { measures: [{ name: "poids", unit: "kg", daily: "mean" }] });
  await save(t.store, { entries: weights.map((value, i) => ({ type: "pesée", title: "Pesée", day: addDays(TODAY, -40 + i * 9), measures: [{ name: "poids", value }] })) });
  await save(t.store, { planned: [2, 5, 9, 12, 16, 19].map((n) => session(addDays(TODAY, -n))) });
  assert.equal((await direction(t.store))?.verdict, "unmeasured");
  await save(t.store, { targets: [{ name: "poids", value: 74 }] });
  const down = await direction(t.store);
  assert.deepEqual([down?.verdict, down?.work?.done, down?.work?.expected, down?.work?.supposed], ["forward", 6, 6, 6]);
  await save(t.store, { targets: [{ name: "poids", value: 85 }] });
  assert.equal((await direction(t.store))?.verdict, "away");
  await save(t.store, { events: [{ title: "Pause", start: addDays(TODAY, -20), end: null, effect: "pause" }] });
  assert.equal((await direction(t.store))?.verdict, "paused");
});

test("the loads of the program tell whether the strength moves", async () => {
  await save(t.store, { measures: [{ name: "charge", subject: "squat", unit: "kg", daily: "max" }, { name: "répétitions", subject: "squat", unit: "", daily: "sum" }], program: { title: "Force", sessions: [{ title: "Jambes", exercises: [{ name: "squat", sets: 3, reps: 8 }] }] } });
  await save(t.store, { entries: [80, 82.5, 85, 87.5, 90].map((value, i) => ({ type: "musculation", title: "Jambes", day: addDays(TODAY, -36 + i * 9), measures: [{ name: "charge", subject: "squat", value, group: 1 }, { name: "répétitions", subject: "squat", value: 8, group: 1 }] })) });
  const found = await direction(t.store);
  assert.deepEqual(found?.results.map((r) => [r.kind, r.way, r.kind === "strength" && r.up]), [["strength", 1, ["squat"]]]);
  assert.match(await essential(t.store), /FORWARD\. Keep the plan/);
});

test("a trip names the usual sessions of the program, until each one is settled, and what replaces them does not hide them", async () => {
  await save(t.store, { program: { title: "Base", sessions: [{ title: "Haut", days: [3] }, { title: "Footing", days: [5], or_days: [6] }, { title: "Bas", days: [1] }] } });
  await save(t.store, { planned: [{ title: "Haut", type: "sport", start: "2026-12-30", silence: "done" }] });
  const trip = await save(t.store, {
    events: [{ title: "À la mer", start: "2026-12-30", end: "2027-01-03", effect: "lighter" }],
    planned: ["a", "b"].map(() => ({ title: "Course en bord de mer", type: "course", start: "2026-12-30", end: "2027-01-02", silence: "done" as const })),
  });
  const during = trip.sessions_during as { planned: number | null; title: string; start: string }[];
  assert.deepEqual(during.map((x) => [x.title, x.planned !== null]).sort(), [["Course en bord de mer", true], ["Course en bord de mer", true], ["Footing", false], ["Haut", true]]);
  assert.match(await essential(t.store), /"À la mer".*usual sessions of the program.*Haut.*Footing/);
  await save(t.store, { planned: during.filter((x) => x.title === "Haut").map((x) => ({ id: x.planned!, said: "cancelled" as const, why: "À la mer" })) });
  assert.match(await essential(t.store), /usual sessions of the program on these days[^\n]*: Footing/);
  await save(t.store, { planned: [{ title: "Footing", type: "sport", start: during.find((x) => x.title === "Footing")!.start, silence: "done", why: "Sur la plage" }] });
  assert.doesNotMatch(await essential(t.store), /usual sessions of the program/);
});

test("a session has one page and one name, from the program as from the journal", async () => {
  const [planned] = t.ids(await save(t.store, { planned: [session(TODAY)] }), "planned");
  const [entry] = t.ids(await save(t.store, { entries: [{ type: "sport", title: "Tour du lac", planned_id: planned! }] }), "entries");
  assert.equal((await t.store.plannedById([planned!]))[0]!.entry_id, entry);
  assert.equal((await t.store.withCards(await t.store.entries(TODAY, TODAY)))[0]!.name, "Séance");
  assert.equal((await show(t.store, "entry", entry!)).name, "Séance");
});

test("a session renamed for a week takes the place of the one it was, which does not come back", async () => {
  await save(t.store, { program: { title: "Base", sessions: [{ title: "Course avec le club", days: [3] }, { title: "Haut", days: [5] }] } });
  const course = { type: "course", silence: "done" as const };
  const [id] = t.ids(await save(t.store, { planned: [{ ...course, title: "Course avec le club", start: "2026-12-30" }] }), "planned");
  await save(t.store, { planned: [{ id: id!, title: "Course à la campagne", start: "2026-12-30", end: "2027-01-02" }] });
  const shown = async () => (await week(t.store, "2026-12-30")).items.map((x) => [x.title, x.number]);
  assert.deepEqual(await shown(), [["Course à la campagne", 1], ["Haut", 2]]);
  await save(t.store, { planned: [{ ...course, title: "Muscu au poids du corps", start: "2026-12-30", end: "2027-01-02", instead_of: "haut" }] });
  assert.deepEqual(await shown(), [["Course à la campagne", 1], ["Muscu au poids du corps", 2]]);
  await assert.rejects(save(t.store, { planned: [{ ...course, title: "Vélo", start: "2026-12-30", instead_of: "Natation" }] }), /no session "Natation"/);
  await save(t.store, { planned: [{ id: id!, title: "Course avec le club" }] });
  assert.equal((await t.store.plannedById([id!]))[0]!.instead_of, null);
});

test("a note goes to sport, to food or to both, and a pain to sport unless told otherwise", async () => {
  const saved = await save(t.store, {
    events: [{ title: "Vacances", effect: "lighter" }, { title: "Genou", effect: "adapt", end: null, pain: { place: "genou", level: 4 } }, { title: "Restaurant", effect: "none", about: "nutrition" }],
    traits: [{ name: "Allergie", value: "arachides", about: "nutrition" }, { name: "Main forte", value: "gauche" }],
  });
  const about = async () => (await t.store.events()).map((e) => e.about);
  assert.deepEqual([await about(), (await t.store.traits()).map((x) => x.about)], [["both", "sport", "nutrition"], ["nutrition", null]]);
  await save(t.store, { events: [{ id: t.ids(saved, "events")[1]!, about: "both" }], traits: [{ name: "allergie", value: "noix" }] });
  assert.deepEqual([(await about())[1], (await t.store.traits())[0]!.about], ["both", "nutrition"], "saying the rest again keeps it");
  await save(t.store, { traits: [{ name: "allergie", value: "noix", about: null }] });
  assert.equal((await t.store.traits())[0]!.about, null);
});
