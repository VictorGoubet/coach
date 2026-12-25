import assert from "node:assert/strict";
import { test } from "node:test";
import { allCards } from "../src/server/cards.ts";
import { essential, more } from "../src/server/context.ts";
import { FIGURES } from "../src/server/names.ts";
import { closePictures, pictureOf, readPicture } from "../src/server/pictures.ts";
import { agreedSessions } from "../src/server/program.ts";
import { page } from "../src/server/page.ts";
import { sessionPage, week } from "../src/server/session.ts";
import { fakeStore } from "./helpers.ts";

const PUSH = [
  { name: "développé couché", sets: 4, reps: [8, 12] as [number, number], load: 60, rest: 90, gear: "barre" },
  { name: "pec fly", sets: 3, reps: 10, circuit: "A" },
  { name: "rowing coudes ouverts", sets: 3, reps: 10, circuit: "A", rest: 120 },
  { name: "presse à cuisses", sets: 4, reps: 10, load: 140, or: [{ name: "leg curl", load: 80 }, "squat"], pick: 2, more: { tempo: "3-1-1" } },
];
const program = { title: "Force", sessions: [{ title: "Haut", type: "musculation", days: [4], duration: "1 h", aim: "Pecs", exercises: PUSH }, { title: "Footing", type: "course à pied", or_days: [6, 7] }] };

/** Thursday 24 December, with the program and its session of the day. */
async function setup() {
  const fake = await fakeStore();
  const saved = await fake.store.save({ program, planned: [{ title: "Haut", type: "musculation", start: "2026-12-24", silence: "done" }, { title: "Haut", type: "musculation", start: "2026-12-31", silence: "done" }] });
  const [now, later] = fake.ids(saved, "planned") as [number, number];
  const names = async (id: number) => (await fake.store.plannedById([id]))[0]!.exercises.map((e) => e.name);
  return { ...fake, now, later, names };
}

test("a session opens with everything needed in front of the machine", async () => {
  const { store, now } = await setup();
  await store.save({
    measures: [{ name: "charge", subject: "développé couché", unit: "kg", daily: "max" }],
    entries: [["2026-12-10", 62.5], ["2026-12-17", 57.5]].map(([day, value]) => ({ type: "musculation", title: "Haut", day: String(day), measures: [{ name: "charge", subject: "développé couché", value: Number(value), group: 1 }] })),
    exercise_cards: [{ name: "rowing coudes ouverts", gear: "haltères", per_hand: true, picture: "dumbbell incline row", muscles: ["dos"], more: { banc: "cran 3" } }],
  });
  const { blocks, aim, duration } = await sessionPage(store, "planned", now);
  assert.deepEqual([aim, duration, blocks.map((b) => b.steps.length)], ["Pecs", "1 h", [1, 2, 1]]);
  const bench = blocks[0]!.steps[0]!.options[0]!;
  assert.deepEqual([bench.last?.load, bench.record?.load, bench.usual, bench.muscles, bench.picture !== null], [57.5, 62.5, 57.5, ["pectoraux"], true]);
  const row = blocks[1]!.steps[1]!.options[0]!;
  assert.deepEqual([row.gear, row.per_hand, row.muscles, row.more, row.picture], ["haltères", true, ["dos"], { banc: "cran 3" }, "Dumbbell_Incline_Row"]);
  const { pick, options } = blocks[2]!.steps[0]!;
  assert.deepEqual([pick, options.map((o) => [o.name, o.sets, o.load])], [2, [["presse à cuisses", 4, 140], ["leg curl", 4, 80], ["squat", 4, undefined]]]);
  assert.match(await more(store), /circuit A[\s\S]*2 of: presse à cuisses or leg curl \(4 sets of 10 reps, 80 kg\)[\s\S]*tempo: 3-1-1/);
  await assert.rejects(sessionPage(store, "program", 9), /does not exist/);
});

test("the card of an exercise keeps the person's name, compares only the same gear, and can be removed", async () => {
  const { store, ids } = await fakeStore();
  const saved = await store.save({
    measures: [{ name: "charge", subject: "leg press", unit: "kg", daily: "max" }],
    exercise_cards: [{ name: "leg press", gear: "presse inclinée", load: 140 }],
    entries: [["2026-12-10", 200], ["2026-12-17", 140]].map(([day, value]) => ({ type: "gym", title: "Jambes", day: String(day), measures: [{ name: "charge", subject: "leg press", value: Number(value) }] })),
  });
  await store.save({ exercises: [{ entry_id: ids(saved, "entries")[0]!, was: "leg press", gear: "presse horizontale" }], exercise_cards: [{ name: "leg press", rename: "ma presse" }] });
  const cards = (await allCards(store, [])) as { name: string; record: { load: number }; also: string[]; load: number }[];
  assert.deepEqual(cards.map((c) => [c.name, c.record.load, c.also, c.load]), [["ma presse", 140, ["leg press"], 140]]);
  await store.save({ exercise_cards: [{ name: "leg press", load: null, note: "Dos bien collé" }] });
  assert.deepEqual((await store.db.all("SELECT name, data->'load' AS load, data->>'note' AS note FROM exercise")), [{ name: "ma presse", load: null, note: "Dos bien collé" }]);
  await store.save({ exercise_cards: [{ name: "ma presse", remove: true }] });
  assert.equal((await store.db.all("SELECT 1 FROM exercise")).length, 0);
  assert.match(JSON.stringify(await store.save({ exercise_cards: [{ name: "truc", picture: "banana cable fly thing" }] })), /pictures_not_found.*Fly/i);
});

test("one exercise changes for a day, or in the program and the sessions to come", async () => {
  const { store, now, later, names } = await setup();
  await store.save({ adjust: [{ planned_id: now, was: "développé couché", is: { name: "pompes" } }, { planned_id: now, was: "pec fly", is: null }, { planned_id: now, is: { name: "gainage", reps: 60, unit: "s" }, after: "pompes" }] });
  assert.deepEqual(await names(now), ["pompes", "gainage", "rowing coudes ouverts", "presse à cuisses"]);
  const [day] = await store.plannedById([now]);
  assert.deepEqual(day!.exercises[0], { name: "pompes", sets: 4, reps: [8, 12], rest: 90 }, "the load and the gear were those of the other one");
  assert.equal((await names(later))[0], "développé couché");
  assert.equal((await agreedSessions(store))[0]!.exercises!.length, 4);

  await assert.rejects(store.save({ adjust: [{ session: "Haut", was: "presse à cuisses", is: { load: 150 } }] }), /why/);
  const saved = await store.save({ adjust: [{ session: "haut", was: "presse à cuisses", is: { load: 150 }, why: "Tu passes 140 facilement." }] });
  assert.deepEqual((saved.planned_changed as number[]).toSorted(), [now, later].toSorted());
  for (const id of [now, later]) assert.equal((await store.plannedById([id]))[0]!.exercises.at(-1)!.load, 150);
  assert.equal((await names(now))[0], "pompes", "what was particular to the day stays");
  await assert.rejects(store.save({ adjust: [{ session: "Haut", was: "vélo", is: null, why: "x" }] }), /There are: développé couché/);
  await assert.rejects(store.save({ adjust: [{ session: "Haut", planned_id: now, was: "x", is: null }] }), /Invalid request/);
});

test("a session that took place keeps the content it had", async () => {
  const { store, now, later, on, names } = await setup();
  on("2026-12-26");
  await store.save({ program: { why: "Plus court.", sessions: [{ title: "Haut", exercises: [{ name: "tractions" }] }] } });
  assert.equal((await names(now)).length, 4);
  assert.deepEqual(await names(later), ["tractions"]);
  await store.save({ program: { why: "Autre chose.", sessions: [{ title: "Boxe" }] } });
  assert.deepEqual(await names(later), ["tractions"]);
});

test("the week lists every session once, whatever its day", async () => {
  const { store, now } = await setup();
  await store.save({ planned: [{ title: "Piscine", type: "natation", start: "2026-12-22", silence: "done" }] });
  const { items } = await week(store);
  assert.deepEqual(items.map((x) => [x.title, x.number, x.id !== null, x.state, x.exercises.length]), [["Haut", 1, true, "planned", 4], ["Footing", 2, false, "planned", 0], ["Piscine", null, true, "supposed", 0]]);
  assert.equal(items[0]!.told, false);
  await store.save({ planned: [{ id: now, said: "confirmed" }] });
  assert.equal((await week(store)).items[0]!.state, "confirmed");
});

test("what a watch gets wrong is suggested from the session, never assumed", async () => {
  const { store, now } = await setup();
  const seen = (subject: string, of: string, part: string, sets: number, load: number) => [
    { ...FIGURES.sets, subject, of, part, value: sets }, { ...FIGURES.reps, subject, of, value: sets * 10 }, { ...FIGURES.load, subject, of, value: load },
  ];
  await store.saveActivities("garmin", [{ id: "1", kind: "strength_training", name: "", day: "2026-12-24", text: "gym", values: [...seen("barbell_bench_press", "bench_press", "muscle_chest", 4, 60), ...seen("barbell_deadlift", "deadlift", "muscle_thighs", 4, 140)] }], true);
  const [message] = await store.pending();
  const saved = await store.save({ messages: [message!.id], entries: [{ type: "musculation", title: "Haut", planned_id: now }] });
  const asked = saved.ask_what_the_watch_saw as { entry_id: number; seen: string; probably: string }[];
  assert.deepEqual(asked.map((a) => a.probably), ["développé couché", "presse à cuisses"]);
  const id = asked[0]!.entry_id;
  const look = async () => ((await store.show("entry", id)) as { compared: { done: { name: string } | null; maybe: { name: string; as: string } | null }[] }).compared.at(-1)!;
  const before = await look();
  assert.deepEqual([before.done, before.maybe!.as], [null, "presse à cuisses"]);
  await store.save({ exercises: [{ entry_id: id, was: before.maybe!.name, is: before.maybe!.as }] }, "person");
  assert.deepEqual([(await look()).done?.name, (await look()).maybe], ["presse à cuisses", null]);
});

test("pictures come from the name, are read by the platform, and no other address can be asked", async () => {
  assert.deepEqual(["bench press", "leg press", "lat pulldown", "run", "hang"].map((n) => pictureOf(n)?.id ?? null), ["Barbell_Bench_Press_-_Medium_Grip", "Leg_Press", "Wide-Grip_Lat_Pulldown", null, null]);
  assert.ok(closePictures("incline row dumbbell thing").includes("Dumbbell_Incline_Row"));
  const asked: string[] = [];
  const get = (async (url: string) => (asked.push(url), new Response("jpg"))) as unknown as typeof fetch;
  assert.equal((await readPicture("Leg_Press", "1", get)).byteLength, 3);
  assert.match(asked[0]!, /^https:\/\/cdn\.jsdelivr\.net\/.*\/Leg_Press\/1\.jpg$/);
  for (const [id, frame] of [["../secret", "0"], ["Leg_Press", "2"]] as const) await assert.rejects(readPicture(id, frame, get), /Unknown picture/);
});

test("the coach is told when its word gets old", async () => {
  const { store, on } = await fakeStore();
  await store.save({ documents: [{ kind: "constraints", title: "C", body: "Rien", load: "always" }, { kind: "assessment", title: "Bilan", body: "Bien.", load: "session" }] });
  assert.doesNotMatch(await essential(store), /Your word on the Me screen/);
  on("2027-01-02");
  assert.match(await essential(store), /Your word on the Me screen dates from/);
});

test("what is left of the week can be done today, and goes back where it was", async () => {
  const { store } = await fakeStore();
  await store.save({ program: { why: "Start", title: "Week", sessions: [{ title: "Climb", type: "climbing", days: [3] }, { title: "Run", type: "running", or_days: [6, 7] }, { title: "Swim", type: "swimming", days: [1] }] } });
  const { planned } = await store.save({ planned: [
    { title: "Run", type: "running", start: "2026-12-21", end: "2026-12-27", silence: "done" },
    { title: "Swim", type: "swimming", start: "2026-12-21", silence: "done", said: "confirmed" },
  ] }) as { planned: number[] };
  const open = async () => (await week(store)).items.filter((x) => x.open).map((x) => x.title);
  assert.deepEqual(await open(), ["Climb", "Run"], "one never planned, one free within the week, not the one already done");
  await store.save({ planned: [{ id: planned[0]!, start: "2026-12-24", end: "2026-12-24" }] }, "person");
  assert.deepEqual(await open(), ["Climb"], "set for today, it is no longer a choice");
  await store.save({ planned: [{ id: planned[0]!, start: "2026-12-21", end: "2026-12-27" }] }, "person");
  const added = await store.save({ planned: [{ title: "Climb", type: "climbing", start: "2026-12-24", silence: "done" }] }, "person") as { planned: number[] };
  assert.deepEqual(await open(), ["Run"]);
  await store.forget({ planned: [added.planned[0]!] });
  assert.deepEqual(await open(), ["Climb", "Run"]);
});

test("the program fills each week by itself, and a change stays in its own week", async () => {
  const { store, on } = await fakeStore();
  await store.save({ program: { title: "Week", sessions: [{ title: "Push", type: "gym", days: [1, 4] }, { title: "Legs", type: "gym", days: [5], exercises: [{ name: "squat", sets: 4 }] }] } });
  const seen = async (from?: string) => (await week(store, from)).items.map((x) => [x.title, x.start.slice(8), x.state, x.usual?.slice(8) ?? "", x.why]);
  assert.deepEqual(await seen(), [["Push", "21", "unknown", "", ""], ["Push", "24", "planned", "", ""], ["Legs", "25", "planned", "", ""]], "nothing is assumed of a past day nobody planned");
  assert.match(await essential(store), /shows these sessions of the program this week[^\n]*Push[^\n]*Legs/);

  await store.save({ planned: [
    { title: "Push", type: "gym", start: "2026-12-24", silence: "done", said: "cancelled", why: "Sore foot" },
    { title: "Legs", type: "gym", start: "2026-12-27", silence: "done", why: "Christmas" },
  ] });
  assert.deepEqual((await seen()).slice(0, 3), [["Push", "24", "cancelled", "", "Sore foot"], ["Push", "21", "unknown", "", ""], ["Legs", "27", "planned", "25", "Christmas"]]);
  const { week: days, planned_tomorrow } = await page(store);
  assert.deepEqual(days.map((d) => [d.planned.map((p) => p.state), d.moved.map((p) => p.title)]).slice(3), [[["cancelled"], []], [[], ["Legs"]], [[], []], [["planned"], []]]);
  assert.deepEqual(planned_tomorrow, []);
  assert.doesNotMatch(await essential(store), /shows these sessions/);
  assert.deepEqual((await seen("2026-12-28")).map((x) => x.slice(1)), [["28", "planned", "", ""], ["31", "planned", "", ""], ["01", "planned", "", ""]], "the next week is as usual");

  await store.save({ events: [{ title: "Flu", start: "2026-12-28", end: "2027-01-01", effect: "pause" }] });
  assert.deepEqual((await seen("2026-12-28"))[0], ["Push", "28", "paused", "", "Flu"]);
  await store.save({ program: { why: "Over", to: "2027-01-03" } });
  assert.deepEqual(await seen("2027-01-04"), [], "a program that is over fills nothing");
  on("2026-12-27");
  const [legs] = (await week(store)).items.filter((x) => x.title === "Legs");
  assert.equal(legs!.adapted, false);
  await store.save({ adjust: [{ planned_id: legs!.id!, was: "squat", is: { sets: 2 } }] });
  assert.equal((await week(store)).items.find((x) => x.title === "Legs")!.adapted, true);
});
