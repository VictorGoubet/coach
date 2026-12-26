import assert from "node:assert/strict";
import { test } from "node:test";
import { LANGUAGES } from "../src/languages/index.ts";
import { more } from "../src/server/coach/context.ts";
import { exportArchive, restoreArchive } from "../src/server/data/archive.ts";
import type { SaveInput } from "../src/server/data/schemas.ts";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { evolution } from "../src/server/progress/evolution.ts";
import { anklesStanding, chairStanding, fatFromBmi, fatFromTape, fatStanding, gripStanding, heartStanding, jumpStanding, leanStanding, longJumpStanding, reachStanding, sprintStanding, staminaStanding, strengthStanding, vo2Standing, waistStanding } from "../src/server/progress/norms.ts";
import { type PartKey, type Profile, profile } from "../src/server/progress/profile.ts";
import { addDays } from "../src/server/time.ts";
import { fakeStore } from "./helpers.ts";

const measures: SaveInput["measures"] = [
  { name: "poids", unit: "kg", daily: "mean" },
  { name: "masse grasse", unit: "%", daily: "mean" },
  { name: "VO2 max", unit: "ml/kg/min", daily: "mean" },
  { name: "fréquence cardiaque au repos", unit: "bpm", daily: "mean" },
  { name: "charge", subject: "développé couché", unit: "kg", daily: "max" },
  { name: "tour de taille", unit: "cm", daily: "mean" },
  { name: "tour de cou", unit: "cm", daily: "mean" },
  { name: "durée", unit: "min", daily: "sum" },
];
const person = { born: "1996-12-25", sex: "male", height: 180 } as const;
const said = (day: string, ...values: [string, number][]) => ({ type: "bilan", title: "Bilan", day, measures: values.map(([name, value]) => ({ name, value })) });
const part = ({ rank }: Profile, key: PartKey) => rank!.axes.flatMap((a) => a.parts).find((x) => x.key === key)!;
const beats = (value: number) => Array.from({ length: 8 }, (_, i) => said(addDays("2026-12-22", -i), ["fréquence cardiaque au repos", value]));
const run = (day: string) => ({ type: "course", title: "Footing", day, measures: [{ name: "durée", value: 60 }] });

test("the norms give what their sources print", () => {
  assert.deepEqual([vo2Standing(45.4, 25, "male").ahead, vo2Standing(33, 65, "female").ahead, vo2Standing(90, 25, "male").ahead], [60, 80, 99]);
  assert.equal(Math.round(fatFromBmi(25, 30, "male") * 10) / 10, 20.7);
  assert.ok(Math.abs(fatFromTape({ waist: 85, neck: 38 }, 178, "male")! - 16.6) < 1);
  assert.equal(fatFromTape({ waist: 70, neck: 32 }, 165, "female"), null, "hips are needed too");
});

test("the same rarity gives the same points, and only the best in the world get them all", () => {
  const middle = [fatStanding(26.1, 30, "male"), fatStanding(37.8, 30, "female"), leanStanding(18.9, "male"), leanStanding(15.4, "female"), heartStanding(65, "male"), jumpStanding(48, 25, "male"), jumpStanding(30.2, 35, "female"), gripStanding(58.8, 35, "male"), staminaStanding(92.4), reachStanding("toes", -2.8, 45, "male"), reachStanding("back", 1.8, 35, "female"), longJumpStanding(216.9, 32, "male"), anklesStanding(11.4, 35, "female"), waistStanding(56.9, 35, "male")];
  assert.deepEqual(middle.map((s) => [s.ahead, Math.round(s.score)]), middle.map(() => [50, 30]));
  assert.equal(sprintStanding(7.42, 20, "male").ahead, 50);
  assert.ok(sprintStanding(8, 45, "male").ahead > sprintStanding(8, 25, "male").ahead, "the same time is worth more later in life");
  assert.equal(chairStanding(6.55, 178, 25, "male").ahead, 50);
  assert.equal(waistStanding(38, 30, "male").score, 100, "a waist below what is healthy gains nothing");
  assert.deepEqual([leanStanding(32, "male"), leanStanding(26, "female"), heartStanding(38, "female")].map((s) => s.score), [100, 100, 100]);
  assert.ok(leanStanding(25, "male").score < 85, "very muscular is still far from Mr Olympia");
  assert.equal(fatStanding(8, 30, "male").score, 100);
  assert.equal(fatStanding(6, 30, "male").score, 100, "leaner than healthy gains nothing");
  assert.ok(fatStanding(3, 30, "male").score < fatStanding(15, 30, "male").score, "and too lean costs");
});

test("nothing is guessed about someone who said nothing", async () => {
  const { store } = await fakeStore();
  const p = await profile(store);
  assert.deepEqual([p.missing, p.body, p.rank, p.goals, p.assessment], [["born", "sex", "height", "weight"], null, null, [], null]);
});

test("the body rests on the best that is known, and says on what", async () => {
  const { store } = await fakeStore();
  await save(store, { person, measures, entries: [said("2026-12-20", ["poids", 80])] });
  const first = await profile(store);
  assert.deepEqual([first.age, first.missing, first.body?.from, first.body?.fat], [29, [], "formula", 20.1]);
  await save(store, { entries: [said("2026-12-21", ["tour de taille", 84], ["tour de cou", 38])] });
  assert.equal((await profile(store)).body?.from, "tape");
  await save(store, { entries: [{ type: "photo", title: "Photos", estimated: true, measures: [{ name: "masse grasse", value: 17, low: 14, high: 20 }] }] });
  const { body } = await profile(store);
  assert.deepEqual([body?.from, body?.low, body?.high, body?.girths.waist], ["coach", 14, 20, 84]);
});

test("a rank needs enough to compare, and only counts what is known", async () => {
  const { store } = await fakeStore();
  await save(store, { person, measures, entries: [said("2026-12-20", ["poids", 80])] });
  assert.equal((await profile(store)).rank, null);
  await save(store, { entries: beats(55) });
  assert.equal((await profile(store)).rank, null, "a resting heart alone says nothing of endurance");
  await save(store, { entries: [said("2026-12-21", ["VO2 max", 54], ["tour de taille", 84], ["tour de cou", 38])] });
  const { rank } = await profile(store);
  assert.deepEqual(rank?.axes.map((a) => [a.key, a.parts.map((x) => x.key)]), [["endurance", ["oxygen", "heart"]], ["body", ["lean", "fat", "waist"]]]);
  const [oxygen, heart] = rank.axes[0]!.parts;
  assert.ok(Math.abs(rank.axes[0]!.score - (oxygen!.score * 3 + heart!.score) / 4) <= 1, "the most telling part counts more");
  assert.ok(rank.grade >= 0 && rank.grade < rank.ladder.length && (rank.next!.missing > 0 || rank.unproven > 0));
  assert.deepEqual(rank.unknown, [{ key: "strength", unknown: ["push", "pull", "legs", "grip"] }, { key: "power", unknown: ["jump", "long_jump", "sprint", "chair"] }, { key: "mobility", unknown: ["toes", "back", "ankles", "hips", "wrists"] }]);
  assert.equal(LANGUAGES.fr.me.grades.length, rank.ladder.length);
  assert.equal(LANGUAGES.en.me.grades.length, rank.ladder.length);
});

test("the top asks for proof, and nobody healthy is told to lose fat", async () => {
  const { store } = await fakeStore();
  await save(store, { person, measures, entries: [said("2026-12-20", ["poids", 80], ["masse grasse", 18], ["VO2 max", 70]), ...beats(42)] });
  const first = await profile(store);
  const { rank } = first;
  assert.ok(rank!.score < 100 && rank!.grade < 6, "more axes are asked for at the top");
  assert.equal(part(first, "fat").step, null);
  await save(store, { entries: [said("2026-12-21", ["VO2 max", 42])] });
  const oxygen = part(await profile(store), "oxygen");
  assert.ok(oxygen.step!.value < 62, "a step stops where the points do");
  await save(store, { entries: [said("2026-12-21", ["masse grasse", 30])] });
  const heavy = part(await profile(store), "fat");
  assert.ok(heavy.step!.value < heavy.value && heavy.step!.value >= 20);
});

test("any big lift says how strong they are, for their weight", async () => {
  const { store } = await fakeStore();
  const lift = (day: string, name: string, load: number | null, reps: number) => ({ type: "musculation", title: "Séance", day, measures: [...(load === null ? [] : [{ name: "charge", subject: name, value: load, group: 1 }]), { name: "répétitions", subject: name, value: reps, group: 1 }] });
  const lifted = [["développé couché", "kg"], ["traction", ""], ["squat", "kg"]] as const;
  await save(store, {
    person, measures: [...measures!.filter((m) => m.name !== "charge"), ...lifted.flatMap(([subject, unit]) => [...(unit ? [{ name: "charge", subject, unit, daily: "max" as const }] : []), { name: "répétitions", subject, unit: "", daily: "sum" as const }])],
    entries: [said("2026-12-20", ["poids", 80], ["masse grasse", 15], ["VO2 max", 50]), lift("2026-12-20", "développé couché", 80, 6), lift("2026-05-01", "développé couché", 140, 1)],
  });
  const strength = async () => (await profile(store)).rank!.axes.find((a) => a.key === "strength")!;
  const pushed = part(await profile(store), "push");
  assert.deepEqual([pushed.value, pushed.unit, pushed.rough], [96, "kg", true], "what was lifted long ago is no longer their strength");
  const alone = (await strength()).score;
  await save(store, { entries: [lift("2026-12-21", "traction", null, 12)] });
  assert.equal(part(await profile(store), "pull").value, 88, "their own weight counts on a bar");
  await save(store, { entries: [lift("2026-12-21", "squat", 60, 5)] });
  assert.ok((await strength()).score < alone, "what is left behind weighs");
  assert.deepEqual(strengthStanding(0.99, 25, "male").ahead, 40);
});

test("the best outings of the journal tell how long they last, easy ones aside, and one word settles it", async () => {
  const { store, ids } = await fakeStore();
  const run = (day: string, km: number, minutes: number, more: Record<string, number> = {}) => ({ type: "course", title: `${km} km`, day, measures: Object.entries({ distance: km, durée: minutes, ...more }).map(([name, value]) => ({ name, value })) });
  const more: SaveInput["measures"] = [["distance", "km"], ["dénivelé", "m"], ["fréquence cardiaque en séance", "bpm"], ["effort ressenti", "/10"]].map(([name, unit]) => ({ name: name!, unit: unit!, daily: "mean" }));
  await save(store, { person, measures: [...measures!, ...more], entries: [said("2026-12-20", ["poids", 80], ["masse grasse", 15], ["VO2 max", 50]), run("2026-10-10", 10, 42.5)] });
  const stamina = async () => part(await profile(store), "stamina") as ReturnType<typeof part> | undefined;
  assert.equal(await stamina(), undefined, "one distance says nothing");
  await save(store, { entries: [run("2026-10-01", 5, 23)] });
  assert.equal(await stamina(), undefined, "slower over the short one: it was easy");
  const [five] = ids(await save(store, { entries: [run("2026-10-03", 5, 20)] }), "entries");
  const first = (await stamina())!;
  assert.ok(first.value > 90 && first.value < 96, `${first.value}`);
  assert.deepEqual(first.ask.map((x) => x.km), [5, 10], "nobody said that they were given in full");

  await save(store, { entries: [run("2026-11-10", 21.1, 125), run("2026-11-12", 21.1, 91, { "effort ressenti": 6 }), run("2026-11-14", 21.1, 91, { dénivelé: 900 }), run("2025-10-01", 21.1, 90)] });
  assert.equal((await stamina())!.value, first.value, "far too slow, rated easy, hilly or too old");

  const [half] = ids(await save(store, { entries: [run("2026-11-20", 21.1, 93)] }), "entries");
  assert.ok((await stamina())!.ask.some((x) => x.entry === half), "the best one counts");
  await save(store, { efforts: [{ entry_id: half!, full: false }] });
  assert.ok(!(await stamina())!.ask.some((x) => x.entry === half));
  const ten = (await stamina())!.ask.find((x) => x.km === 10)!.entry;
  await save(store, { efforts: [{ entry_id: five!, full: true }, { entry_id: ten, full: true }] });
  assert.deepEqual([(await stamina())!.value, (await stamina())!.ask], [first.value, []]);
  await save(store, { entries: [{ ...run("2026-10-03", 5, 20), title: "Parkrun", replaces: five! }] });
  assert.deepEqual((await stamina())!.ask, [], "what was said of it stays when the coach rewrites it");
});

test("a hard heart tells a race from a jog", async () => {
  const { store } = await fakeStore();
  const run = (day: string, km: number, minutes: number, heart: number) => ({ type: "course", title: `${km} km`, day, measures: [{ name: "distance", value: km }, { name: "durée", value: minutes }, { name: "fréquence cardiaque en séance", value: heart }] });
  await save(store, {
    person, measures: [...measures!, { name: "distance", unit: "km", daily: "sum" }, { name: "fréquence cardiaque en séance", unit: "bpm", daily: "mean" }],
    entries: [said("2026-12-20", ["poids", 80], ["masse grasse", 15], ["VO2 max", 50]), run("2026-10-01", 5, 20, 178), run("2026-10-08", 5, 20.2, 176), run("2026-10-15", 5, 20.1, 177), run("2026-10-22", 10, 43, 140)],
  });
  const known = async () => (await profile(store)).rank!.axes.flatMap((a) => a.parts).some((x) => x.key === "stamina");
  assert.equal(await known(), false);
  await save(store, { entries: [run("2026-10-29", 10, 43, 172)] });
  assert.equal(await known(), true);
});

test("a target remembers where it started, and moves with the measure", async () => {
  const { store, on } = await fakeStore();
  await save(store, { person, measures, entries: [said("2026-12-20", ["poids", 80])] });
  await save(store, { targets: [{ name: "poids", value: 76, by: "2027-03-01" }, { name: "durée", value: 180, per: "week" }] });
  on("2027-01-20");
  await save(store, { entries: [said("2027-01-20", ["poids", 78]), run("2027-01-19"), run("2027-01-20")] });
  await save(store, { targets: [{ name: "poids", value: 75 }] });
  const p = await profile(store);
  assert.deepEqual(p.goals.map((g) => [g.start, g.now, g.value, g.progress]), [[80, 78, 75, 0.4], [null, 30, 180, null]]);
  assert.equal(p.body_goal?.weight, 75);
  assert.match(await more(store), /Target: poids 75 kg wanted[^\n]*, 80 at the start, 78 now/);
  await save(store, { targets: [{ name: "poids", value: null }] });
  assert.equal((await profile(store)).goals.length, 1);
});

test("no figure of the body for a minor, or for someone who turned it off", async () => {
  const { store } = await fakeStore();
  const known = { measures, entries: ["2026-12-20", "2026-12-21"].map((day) => said(day, ["poids", 60], ["masse grasse", 15], ["tour de taille", 70], ["VO2 max", 50])), targets: [{ name: "poids", value: 58 }, { name: "tour de taille", value: 68 }] };
  await save(store, { person: { ...person, born: "2010-01-01" }, ...known });
  const hidden = async () => {
    const p = await profile(store);
    assert.deepEqual([p.body, p.body_goal, p.rank, p.goals], [null, null, null, []]);
    assert.deepEqual((await evolution(store, { days: "28", health: "" })).trends.map((h) => h.key), ["vo2_max"]);
  };
  await hidden();
  await save(store, { person: { ...person, body: false } });
  await hidden();
  assert.match(await more(store), /turned off/);
});

test("the check-up is archived, and an erased measure takes its target away", async () => {
  const { store, database, ids } = await fakeStore();
  const saved = await save(store, { person: { ...person, shape: { shoulders: 1.1 } }, measures, entries: [said("2026-12-20", ["poids", 80])], targets: [{ name: "poids", value: 76.25 }], documents: [{ kind: "assessment", title: "Bilan", body: "Ça avance.", load: "session" }] });
  assert.ok(ids(saved, "documents").length);
  const copy = Buffer.from(await new Response(exportArchive(database, true)).arrayBuffer());
  const again = await fakeStore();
  await restoreArchive(again.database, copy);
  const p = await profile(again.store);
  assert.deepEqual([p.person.shape, p.goals[0]?.value, p.assessment?.body], [{ shoulders: 1.1 }, 76.25, "Ça avance."]);
  const weight = (await again.store.measures()).find((m) => m.name === "poids")!;
  await forget(again.store, { measures: [weight.id] });
  assert.equal((await profile(again.store)).goals.length, 0);
  assert.doesNotMatch(await again.everything(), /76\.25/);
});

test("an erased weighing does not survive as the start of a target", async () => {
  const { store, ids, everything } = await fakeStore();
  const [id] = ids(await save(store, { person, measures, entries: [said("2026-12-20", ["poids", 83.75])], targets: [{ name: "poids", value: 76 }] }), "entries");
  assert.match(await everything(), /83\.75/);
  const later = ids(await save(store, { entries: [said("2027-01-02", ["poids", 82])] }), "entries");
  await forget(store, { entries: later });
  assert.equal((await profile(store)).goals[0]?.start, 83.75, "what came after changes nothing");
  await forget(store, { entries: [id!] });
  assert.doesNotMatch(await everything(), /83\.75/);
  await save(store, { entries: [said("2026-12-23", ["poids", 82])], targets: [{ name: "poids", value: 76 }] });
  assert.equal((await profile(store)).goals[0]?.start, 82, "the next one starts it again");
});

test("the build goes with the last photo it was read in", async () => {
  const { store } = await fakeStore();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await store.addPhoto(new Uint8Array(png), undefined, "");
  await save(store, { person: { shape: { shoulders: 1.1 } } });
  await forget(store, { photos: (await store.photos()).map((p) => p.id) });
  assert.equal((await store.person()).shape, null);
});

test("fingers that just reach the toes count, and nobody supple is asked for more", async () => {
  const { store } = await fakeStore();
  const reach: SaveInput["measures"] = ["toucher ses pieds", "mains dans le dos"].map((name) => ({ name, unit: "cm", daily: "max" }));
  await save(store, { person, measures: [...measures!, ...reach], entries: [said("2026-12-20", ["poids", 80], ["masse grasse", 15], ["VO2 max", 50], ["toucher ses pieds", 0], ["mains dans le dos", 8])] });
  const { parts } = (await profile(store)).rank!.axes.find((a) => a.key === "mobility")!;
  assert.deepEqual(parts.map((x) => [x.key, x.value, x.step === null]), [["toes", 0, false], ["back", 8, true]]);
});

test("open hips are shown without a score, and change nothing to the rank", async () => {
  const { store } = await fakeStore();
  const reach: SaveInput["measures"] = [{ name: "genou au mur", unit: "cm", daily: "max" }, { name: "ouverture des hanches", unit: "cm", daily: "min" }];
  await save(store, { person, measures: [...measures!, ...reach], entries: [said("2026-12-20", ["poids", 80], ["masse grasse", 15], ["VO2 max", 50], ["genou au mur", 11])] });
  const mobility = async () => (await profile(store)).rank!;
  const before = await mobility();
  await save(store, { entries: [said("2026-12-21", ["ouverture des hanches", 6])] });
  const after = await mobility();
  assert.deepEqual([after.score, after.axes.map((a) => a.score)], [before.score, before.axes.map((a) => a.score)]);
  assert.deepEqual(after.axes.find((a) => a.key === "mobility")!.parts.map((x) => [x.key, x.weight, x.value]), [["ankles", 2, 11], ["hips", 0, 6]]);
});

test("the tape shows each girth and how it moved, and keeps the other lengths apart", async () => {
  const { store } = await fakeStore();
  const cm = (name: string, domain?: string) => ({ name, unit: "cm", daily: "mean" as const, ...(domain ? { domain } : {}) });
  await save(store, { person, measures: [...measures!, cm("tour de cuisse"), cm("entrejambe", "body")] });
  for (const [day, waist, thigh] of [["2026-10-01", 90, 55], ["2026-11-15", 88, 55.5], ["2026-12-20", 86.5, 56]] as const)
    await save(store, { entries: [said(day, ["poids", 80], ["tour de taille", waist], ["tour de cuisse", thigh], ["entrejambe", 81])] });
  const { tape, body } = await profile(store);
  const waist = tape!.girths.find((g) => g.key === "waist")!;
  assert.deepEqual([waist.value, waist.last, waist.first], [86.5, { by: -1.5, day: "2026-11-15" }, { by: -3.5, day: "2026-10-01" }]);
  assert.deepEqual([body?.girths, tape!.others], [{ waist: 86.5, thigh: 56 }, [{ name: "entrejambe", value: 81, unit: "cm" }]]);
  const shown = [...(await evolution(store, { days: "90" })).trends, ...(await evolution(store, { days: "90", health: "" })).trends].map((x) => x.name);
  assert.deepEqual([shown.includes("tour de cuisse"), shown.includes("entrejambe")], [true, false]);
  await save(store, { person: { body: false } });
  assert.equal((await profile(store)).tape, null);
});
