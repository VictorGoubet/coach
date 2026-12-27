import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { essential, turn } from "../src/server/coach/context.ts";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { type Result, type Work, direction, judge, move } from "../src/server/progress/direction.ts";
import { profile } from "../src/server/progress/profile.ts";
import { momentPage } from "../src/server/page/moment.ts";
import { stats } from "../src/server/progress/stats.ts";
import { addDays } from "../src/server/time.ts";
import { week } from "../src/server/training/session.ts";
import { fakeStore } from "./helpers.ts";

let t: Awaited<ReturnType<typeof fakeStore>>;
beforeEach(async () => (t = await fakeStore()));

const first = (saved: Record<string, unknown>) => t.ids(saved, "moments")[0]!;
const TODAY = "2026-12-24";
const states = async (from: string, to: string) => (await t.store.planned(from, to)).map((p) => p.state);

test("nobody waits for a session during a pause, even told afterwards, and it can still be done", async () => {
  await save(t.store, { moments: [
    { activity: "sport", title: "Séance", day: "2026-12-20", status: "planned" },
    { activity: "sport", title: "Séance", day: "2026-12-22", status: "planned" },
    { activity: "sport", title: "Séance", day: "2026-12-27" },
    { meal: "sport", title: "Repas", day: "2026-12-27" },
  ] });
  assert.deepEqual(await states("2026-12-20", "2026-12-22"), ["assumed", "assumed"]);
  const saved = await save(t.store, { moments: [{ title: "Grippe", event: "other", start: "2026-12-21", end: null, effect: "pause" }] });
  const id = first(saved);
  assert.deepEqual(await states("2026-12-20", "2026-12-27"), ["assumed", "paused", "paused", "planned"]);
  assert.equal((saved.sessions_during as object[]).length, 2);
  const [, during] = await t.store.planned("2026-12-20", "2026-12-22");
  await save(t.store, { moments: [{ id, end: "2026-12-24" }, { id: during!.id, status: "done" }] });
  assert.deepEqual(await states("2026-12-22", "2026-12-27"), ["done", "planned", "planned"]);
  await save(t.store, { moments: [{ id, remove: true }] });
  assert.deepEqual(await t.store.events(), []);
});

test("a week that is only partly paused still expects its sessions", async () => {
  await save(t.store, { moments: [
    { title: "Week-end", event: "other", start: "2026-12-26", end: "2026-12-27", effect: "pause" },
    { activity: "sport", title: "Séance", start: "2026-12-21", end: "2026-12-27", status: "planned" },
  ] });
  assert.deepEqual(await states("2026-12-21", "2026-12-27"), ["planned"]);
});

test("an event changes field by field, and cannot end before it starts", async () => {
  const id = first(await save(t.store, { moments: [{ title: "Mariage", event: "other", start: "2027-02-20", effect: "adapt", back_on: "2027-02-22" }] }));
  await save(t.store, { moments: [{ id, start: "2027-02-27", text: "À Lyon" }] });
  assert.deepEqual((await t.store.events())[0], { id, title: "Mariage", type: "", start: "2027-02-27", end: "2027-02-27", effect: "adapt", feeling: null, note: "À Lyon", ask_on: "2027-02-22", ask: "", pain: null, about: "both" });
  await assert.rejects(save(t.store, { moments: [{ id, end: "2027-02-01" }] }), /ends before/);
});

test("the coach sees what comes, what goes on and what to ask", async () => {
  await save(t.store, { moments: [
    { title: "Mariage", event: "other", start: "2027-02-20", effect: "adapt" },
    { title: "Vacances", event: "other", start: "2026-12-23", end: "2027-01-03", effect: "lighter", text: "Sans salle" },
    { title: "Déménagement", event: "other", start: "2026-12-12", end: "2026-12-14", effect: "pause", back_on: "2026-12-24" },
    { title: "Ancien", event: "other", start: "2026-10-01" },
  ] });
  const text = await essential(t.store);
  assert.match(text, /Mariage: .*in 58 days/);
  assert.match(text, /Vacances: from .* going on now\. lighter sessions\. Sans salle/);
  assert.match(text, /To ask, once and lightly: how "Déménagement"/);
  assert.doesNotMatch(text, /Ancien/);
  assert.match(await turn(t.store, { id: 1, at: t.clock.now.toISOString() }), /In their life now: Vacances/);
});

test("feelings are kept with their day, and several low ones make a signal", async () => {
  await save(t.store, { moments: [
    { title: "Pas en forme", event: "other", start: "2026-12-15", tags: { feeling: ["low"] } },
    { title: "Fatigue", event: "other", start: "2026-12-22", tags: { feeling: ["low"] } },
    { title: "Peu d'énergie", event: "other", start: "2026-12-25", effect: "lighter", text: "Garde de nuit", tags: { feeling: ["low"] } },
  ] });
  const before = await essential(t.store);
  assert.match(before, /How they felt[^#]*Pas en forme[^#]*Fatigue/);
  assert.match(before, /In their life[^#]*Peu d'énergie.*tomorrow\. Feels low\. lighter sessions\. Garde de nuit/);
  assert.doesNotMatch(before, /Felt low/);
  await save(t.store, { moments: [{ title: "Pas dormi", event: "other", start: "2026-12-24", tags: { feeling: ["low"] } }] });
  assert.match(await essential(t.store), /Felt low 3 times/);
});

test("a curve knows what was going on, but not every mood", async () => {
  await save(t.store, {
    labels: [{ kind: "measure", name: "poids", unit: "kg", daily: "mean" }],
    moments: [
      { title: "Vacances", event: "other", start: "2026-11-28", end: "2026-12-05", effect: "pause" },
      { title: "Fatigue", event: "other", start: "2026-12-06", tags: { feeling: ["low"] } },
      { log: "pesée", title: "Pesée", day: "2026-12-10", figures: { poids: 80 } },
    ],
  });
  const during = async (from: string) => (await stats(t.store, { measure: "poids", agg: "mean", by: "day", from })).events;
  assert.deepEqual(await during("2026-12-01"), [{ title: "Vacances", start: "2026-11-28", end: "2026-12-05" }]);
  assert.deepEqual(await during("2026-12-07"), []);
});

test("a deleted event leaves no word behind", async () => {
  const message = await t.say("Je vais à Ouagadougou");
  const id = first(await save(t.store, { messages: [message], moments: [{ title: "Ouagadougou", event: "other", effect: "pause" }] }));
  assert.equal((await t.store.search({ query: "ouagadougou", kind: "moment" })).length, 1);
  await forget(t.store, { messages: [id], moments: [id] });
  assert.doesNotMatch(await t.everything(), /ouagadougou/i);
});

test("the other figures of a scale come with the body, and go with it", async () => {
  await save(t.store, {
    person: { born: "1995-01-01", sex: "male", height: 180 },
    labels: [
      { kind: "measure", name: "poids", unit: "kg", daily: "mean" },
      { kind: "measure", name: "masse grasse", unit: "%", daily: "mean" },
      { kind: "measure", name: "eau corporelle", unit: "%", daily: "mean" },
      { kind: "measure", name: "masse osseuse", unit: "kg", daily: "mean" },
    ],
  });
  await save(t.store, { moments: [{ log: "pesée", title: "Balance", figures: { poids: 78, "masse grasse": 18, "eau corporelle": 57.2, "masse osseuse": 3.3 } }] });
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
  const work = (done: number): Work => ({ basis: "plan", done, expected: 12, assumed: 0, dropped: 0 });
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
  await save(t.store, { labels: [{ kind: "measure", name: "poids", unit: "kg", daily: "mean" }] });
  await save(t.store, { moments: weights.map((value, i) => ({ log: "pesée", title: "Pesée", day: addDays(TODAY, -40 + i * 9), figures: { poids: value } })) });
  await save(t.store, { moments: [2, 5, 9, 12, 16, 19].map((n) => ({ activity: "sport", title: "Séance", day: addDays(TODAY, -n), status: "planned" as const })) });
  assert.equal((await direction(t.store))?.verdict, "unmeasured");
  await save(t.store, { targets: [{ measure: "poids", value: 74 }] });
  const down = await direction(t.store);
  assert.deepEqual([down?.verdict, down?.work?.done, down?.work?.expected, down?.work?.assumed], ["forward", 6, 6, 6]);
  await save(t.store, { targets: [{ measure: "poids", value: 85 }] });
  assert.equal((await direction(t.store))?.verdict, "away");
  await save(t.store, { moments: [{ title: "Pause", event: "other", start: addDays(TODAY, -20), end: null, effect: "pause" }] });
  assert.equal((await direction(t.store))?.verdict, "paused");
});

test("the loads of the program tell whether the strength moves", async () => {
  await save(t.store, {
    labels: [
      { kind: "measure", name: "charge", unit: "kg", daily: "max" },
      { kind: "exercise", name: "squat" },
      { kind: "measure", name: "répétitions", unit: "", daily: "sum" },
    ],
    notes: [{ topic: "program", title: "Force", text: "" }],
    routines: [{ title: "Jambes", activity: "other", steps: [{ name: "squat", sets: 3, reps: 8 }] }],
  });
  await save(t.store, { moments: [
    { activity: "musculation", title: "Jambes", day: "2026-11-18", of: { squat: [{ charge: 80, répétitions: 8 }] }, routine: null },
    { activity: "musculation", title: "Jambes", day: "2026-11-27", of: { squat: [{ charge: 82.5, répétitions: 8 }] }, routine: null },
    { activity: "musculation", title: "Jambes", day: "2026-12-06", of: { squat: [{ charge: 85, répétitions: 8 }] }, routine: null },
    { activity: "musculation", title: "Jambes", day: "2026-12-15", of: { squat: [{ charge: 87.5, répétitions: 8 }] }, routine: null },
    { activity: "musculation", title: "Jambes", of: { squat: [{ charge: 90, répétitions: 8 }] }, routine: null },
  ] });
  const found = await direction(t.store);
  assert.deepEqual(found?.results.map((r) => [r.kind, r.way, r.kind === "strength" && r.up]), [["strength", 1, ["squat"]]]);
  assert.match(await essential(t.store), /FORWARD\. Keep the plan/);
});

test("a trip names the usual sessions of the program, until each one is settled, and what replaces them does not hide them", async () => {
  await save(t.store, {
    notes: [{ topic: "program", title: "Base", text: "" }],
    routines: [
      { title: "Haut", activity: "other", days: [3] },
      { title: "Footing", activity: "other", days: [5], or_days: [6] },
      { title: "Bas", activity: "other", days: [1] },
    ],
  });
  await save(t.store, { moments: [{ activity: "sport", title: "Haut", day: "2026-12-30", routine: "Haut" }] });
  const trip = await save(t.store, { moments: [
    { title: "À la mer", event: "other", start: "2026-12-30", end: "2027-01-03", effect: "lighter" },
    { activity: "course", title: "Course en bord de mer", start: "2026-12-30", end: "2027-01-02", routine: null },
    { activity: "course", title: "Course en bord de mer", start: "2026-12-30", end: "2027-01-02", routine: null },
  ] });
  const during = trip.sessions_during as { moment: number; title: string; start: string }[];
  assert.deepEqual(during.map((x) => x.title).sort(), ["Course en bord de mer", "Course en bord de mer", "Footing", "Haut"]);
  assert.match(await essential(t.store), /"À la mer".*usual sessions of the program.*Haut.*Footing/);
  await save(t.store, { moments: during.filter((x) => x.title === "Haut").map((x) => ({ id: x.moment, status: "cancelled" as const, why: "À la mer" })) });
  assert.match(await essential(t.store), /usual sessions of the program on these days[^\n]*: Footing/);
  await save(t.store, { moments: [{ id: during.find((x) => x.title === "Footing")!.moment, why: "Sur la plage" }] });
  assert.doesNotMatch(await essential(t.store), /usual sessions of the program/);
});

test("a session has one page and one name, from the program as from the journal", async () => {
  const [id] = t.ids(await save(t.store, { moments: [{ activity: "sport", title: "Séance", day: TODAY, status: "planned" }] }), "moments");
  assert.deepEqual([(await momentPage(t.store, id!)).session!.title, (await momentPage(t.store, id!)).told], ["Séance", null]);
  assert.deepEqual(t.ids(await save(t.store, { moments: [{ id: id!, text: "Tour du lac", status: "done" }] }), "moments"), [id]);
  const { told, session } = await momentPage(t.store, id!);
  assert.deepEqual([told!.id, told!.title, told!.text, session], [id, "Séance", "Tour du lac", null]);
  assert.equal((await show(t.store, "moment", id!)).title, "Séance");
});

test("a session renamed for a week takes the place of the one it was, which does not come back", async () => {
  await save(t.store, {
    notes: [{ topic: "program", title: "Base", text: "" }],
    routines: [{ title: "Course avec le club", activity: "other", days: [3] }, { title: "Haut", activity: "other", days: [5] }],
  });
  const [id] = t.ids(await save(t.store, { moments: [{ activity: "course", title: "Course avec le club", day: "2026-12-30", routine: "Course avec le club" }] }), "moments");
  await save(t.store, { moments: [{ id: id!, title: "Course à la campagne", start: "2026-12-30", end: "2027-01-02" }] });
  const shown = async () => (await week(t.store, "2026-12-30")).items.map((x) => [x.title, x.agreed?.title]).sort();
  assert.deepEqual(await shown(), [["Course à la campagne", "Course avec le club"], ["Haut", "Haut"]]);
  await save(t.store, { moments: [{ activity: "course", title: "Muscu au poids du corps", start: "2026-12-30", end: "2027-01-02", routine: "haut" }] });
  assert.deepEqual(await shown(), [["Course à la campagne", "Course avec le club"], ["Muscu au poids du corps", "Haut"]]);
  await assert.rejects(save(t.store, { moments: [{ activity: "course", title: "Vélo", day: "2026-12-30", routine: "Natation" }] }), /no session "Natation"/);
  await save(t.store, { moments: [{ id: id!, title: "Course avec le club", routine: "Course avec le club" }] });
  assert.equal((await t.store.plannedById([id!]))[0]!.agreed!.title, "Course avec le club");
});

test("a note goes to sport, to food or to both, and a pain to sport unless told otherwise", async () => {
  const saved = await save(t.store, {
    moments: [
      { title: "Vacances", event: "other", effect: "lighter" },
      { title: "Genou", event: "other", end: null, effect: "adapt", of: { genou: { pain: 4 } } },
      { title: "Restaurant", event: "other", tags: { topic: ["nutrition"] } },
    ],
    notes: [{ title: "Allergie", text: "arachides", tags: { topic: ["nutrition"] } }, { title: "Main forte", text: "gauche" }],
  });
  const about = async () => (await t.store.events()).map((e) => e.about);
  assert.deepEqual([await about(), (await t.store.traits()).map((x) => x.about)], [["both", "sport", "nutrition"], ["nutrition", null]]);
  await save(t.store, { moments: [{ id: t.ids(saved, "moments")[1]!, tags: { topic: ["sport", "nutrition"] } }], notes: [{ title: "allergie", text: "noix" }] });
  assert.deepEqual([(await about())[1], (await t.store.traits())[0]!.about], ["both", "nutrition"], "saying the rest again keeps it");
  await save(t.store, { notes: [{ title: "allergie", text: "noix", tags: { topic: [] } }] });
  assert.equal((await t.store.traits())[0]!.about, null);
});
