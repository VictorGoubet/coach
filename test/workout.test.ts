import assert from "node:assert/strict";
import { lived } from "../src/server/training/done.ts";
import { test } from "node:test";
import { essential, more } from "../src/server/coach/context.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { page } from "../src/server/page/page.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { allCards, picturesFor } from "../src/server/training/cards.ts";
import { lastDay, stateOf } from "../src/server/training/days.ts";
import { FIGURES } from "../src/server/training/names.ts";
import { closePictures, pictureOf, readPicture } from "../src/server/training/pictures.ts";
import { sessionPage, week } from "../src/server/training/session.ts";
import { fakeStore } from "./helpers.ts";


const PUSH = [
  { name: "développé couché", sets: 4, reps: [8, 12] as [number, number], load: 60, rest: 90, gear: "barre" },
  { name: "pec fly", sets: 3, reps: 10, circuit: "A" },
  { name: "rowing sur banc", sets: 3, reps: 10, circuit: "A", rest: 120 },
  { name: "presse à cuisses", sets: 4, reps: 10, load: 140, or: [{ name: "leg curl", load: 80 }, "squat"], pick: 2, more: { tempo: "3-1-1" } },
];
const program = { title: "Force", sessions: [{ title: "Haut", type: "musculation", days: [4], duration: "1 h", aim: "Pecs", exercises: PUSH }, { title: "Footing", type: "course à pied", or_days: [6, 7] }] };

/** Thursday 24 December, with the program and its session of the day. */
async function setup() {
  const fake = await fakeStore();
  const saved = await save(fake.store, { program, planned: [{ title: "Haut", type: "musculation", start: "2026-12-24", silence: "done" }, { title: "Haut", type: "musculation", start: "2026-12-31", silence: "done" }] });
  const [now, later] = fake.ids(saved, "planned") as [number, number];
  const names = async (id: number) => (await fake.store.plannedById([id]))[0]!.exercises.map((e) => e.name);
  return { ...fake, now, later, names };
}

test("a session opens with everything needed in front of the machine", async () => {
  const { store, now } = await setup();
  await save(store, {
    measures: [{ name: "charge", subject: "développé couché", unit: "kg", daily: "max" }],
    entries: [["2026-12-10", 62.5], ["2026-12-17", 57.5]].map(([day, value]) => ({ type: "musculation", title: "Haut", day: String(day), measures: [{ name: "charge", subject: "développé couché", value: Number(value), group: 1 }] })),
    exercise_cards: [{ name: "rowing sur banc", gear: "haltères", per_hand: true, picture: "dumbbell incline row", muscles: ["dos"], more: { banc: "cran 3" } }],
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
  const saved = await save(store, {
    measures: [{ name: "charge", subject: "leg press", unit: "kg", daily: "max" }],
    exercise_cards: [{ name: "leg press", gear: "presse inclinée", load: 140 }],
    entries: [["2026-12-10", 200], ["2026-12-17", 140]].map(([day, value]) => ({ type: "gym", title: "Jambes", day: String(day), measures: [{ name: "charge", subject: "leg press", value: Number(value) }] })),
  });
  await save(store, { exercises: [{ entry_id: ids(saved, "entries")[0]!, was: "leg press", gear: "presse horizontale" }], exercise_cards: [{ name: "leg press", rename: "ma presse" }] });
  const cards = (await allCards(store, [])) as { name: string; record: { load: number }; also: string[]; load: number }[];
  assert.deepEqual(cards.map((c) => [c.name, c.record.load, c.also, c.load]), [["ma presse", 140, ["leg press"], 140]]);
  await save(store, { exercise_cards: [{ name: "leg press", load: null, note: "Dos bien collé" }] });
  assert.deepEqual((await store.db.all("SELECT name, data->'load' AS load, data->>'note' AS note FROM exercise")), [{ name: "ma presse", load: null, note: "Dos bien collé" }]);
  await save(store, { exercise_cards: [{ name: "ma presse", remove: true }] });
  assert.equal((await store.db.all("SELECT 1 FROM exercise")).length, 0);
  assert.match(JSON.stringify(await save(store, { exercise_cards: [{ name: "truc", picture: "banana cable fly thing" }] })), /pictures_not_found.*Fly/i);
});

test("one exercise changes for a day, or in the program and the sessions to come", async () => {
  const { store, now, later, names } = await setup();
  await save(store, { adjust: [{ planned_id: now, was: "développé couché", is: { name: "pompes" } }, { planned_id: now, was: "pec fly", is: null }, { planned_id: now, is: { name: "gainage", reps: 60, unit: "s" }, after: "pompes" }] });
  assert.deepEqual(await names(now), ["pompes", "gainage", "rowing sur banc", "presse à cuisses"]);
  const [day] = await store.plannedById([now]);
  assert.deepEqual(day!.exercises[0], { name: "pompes", sets: 4, reps: [8, 12], rest: 90 }, "the load and the gear were those of the other one");
  assert.equal((await names(later))[0], "développé couché");
  assert.equal((await store.agreedSessions())[0]!.exercises!.length, 4);

  await assert.rejects(save(store, { adjust: [{ session: "Haut", was: "presse à cuisses", is: { load: 150 } }] }), /why/);
  const saved = await save(store, { adjust: [{ session: "haut", was: "presse à cuisses", is: { load: 150 }, why: "Tu passes 140 facilement." }] });
  assert.deepEqual((saved.planned_changed as number[]).toSorted(), [now, later].toSorted());
  for (const id of [now, later]) assert.equal((await store.plannedById([id]))[0]!.exercises.at(-1)!.load, 150);
  assert.equal((await names(now))[0], "pompes", "what was particular to the day stays");
  await assert.rejects(save(store, { adjust: [{ session: "Haut", was: "vélo", is: null, why: "x" }] }), /There are: développé couché/);
  await assert.rejects(save(store, { adjust: [{ session: "Haut", planned_id: now, was: "x", is: null }] }), /Invalid request/);
});

test("an alternative changes alone, and keeps the exercise it stands for", async () => {
  const { store, now } = await setup();
  const press = async () => (await store.plannedById([now]))[0]!.exercises.at(-1)!;
  await save(store, { adjust: [{ planned_id: now, was: "leg curl", is: { load: 85 } }, { planned_id: now, was: "squat", is: { name: "fentes", load: 16 } }] });
  assert.deepEqual([(await press()).load, (await press()).or], [140, [{ name: "leg curl", load: 85 }, { name: "fentes", load: 16 }]]);
  await save(store, { adjust: [{ planned_id: now, was: "fentes", is: null }] });
  assert.deepEqual([(await press()).name, (await press()).or], ["presse à cuisses", [{ name: "leg curl", load: 85 }]]);
});

test("two cards never share a name", async () => {
  const { store } = await fakeStore();
  await save(store, { exercise_cards: [{ name: "leg press", load: 140 }, { name: "hack squat", load: 80 }] });
  await assert.rejects(save(store, { exercise_cards: [{ name: "hack squat", rename: "leg press" }] }), /already called "leg press"/);
});

test("sets of different loads are noted line by line", async () => {
  const { store } = await fakeStore();
  const pyramid = [[12, 60], [10, 70], [8, 80]].map(([reps, load]) => ({ name: "développé couché", sets: 1, reps: reps!, load: load! }));
  await save(store, { program: { title: "Force", sessions: [{ title: "Haut", exercises: pyramid }] } });
  const saved = await save(store, { entries: [{ type: "musculation", title: "Haut", as_planned: true }] });
  assert.match(JSON.stringify(saved.noted_as_planned), /3 sets, 30 reps in all, 80 kg/);
});

test("a session that took place keeps the content it had", async () => {
  const { store, now, later, on, names } = await setup();
  on("2026-12-26");
  await save(store, { program: { why: "Plus court.", sessions: [{ title: "Haut", exercises: [{ name: "tractions" }] }] } });
  assert.equal((await names(now)).length, 4);
  assert.deepEqual(await names(later), ["tractions"]);
  await save(store, { program: { why: "Autre chose.", sessions: [{ title: "Boxe" }] } });
  assert.deepEqual(await names(later), ["tractions"]);
});

test("the week lists every session once, whatever its day", async () => {
  const { store, now } = await setup();
  await save(store, { planned: [{ title: "Piscine", type: "natation", start: "2026-12-22", silence: "done" }] });
  const { items } = await week(store);
  assert.deepEqual(items.map((x) => [x.title, x.number, x.id !== null, x.state, x.exercises.length]), [["Haut", 1, true, "planned", 4], ["Footing", 2, false, "planned", 0], ["Piscine", null, true, "supposed", 0]]);
  assert.equal(items[0]!.entry_id, null);
  await save(store, { planned: [{ id: now, said: "confirmed" }] });
  assert.equal((await week(store)).items[0]!.state, "confirmed");
});

test("something to think of is no session: it is told apart and counts for nothing", async () => {
  const { store } = await setup();
  await save(store, { planned: [{ title: "Photo", type: "Note", start: "2026-12-22", silence: "done" }] });
  assert.deepEqual((await week(store)).items.filter((x) => x.note).map((x) => x.title), ["Photo"]);
  assert.ok(!(await store.activeDays("2026-12-22", "2026-12-22")).length);
});

test("an optional session whose day is over was not done, and can still be ticked", async () => {
  const { store } = await fakeStore();
  await save(store, { program: { title: "Week", sessions: [{ title: "HIIT", optional: true, or_days: [2] }, { title: "Swim", optional: true, or_days: [2, 7] }, { title: "Run", or_days: [2] }] } });
  const { items, today } = await week(store);
  assert.deepEqual(items.map((x) => [x.title, stateOf(x, today), lastDay(x)]), [["HIIT", "not_done", "2026-12-22"], ["Swim", "planned", "2026-12-27"], ["Run", "planned", "2026-12-22"]]);
});

test("what a watch gets wrong is suggested from the session, never assumed", async () => {
  const { store, now } = await setup();
  const seen = (subject: string, of: string, part: string, sets: number, load: number) => [
    { ...FIGURES.sets, subject, of, part, value: sets }, { ...FIGURES.reps, subject, of, value: sets * 10 }, { ...FIGURES.load, subject, of, value: load },
  ];
  await saveActivities(store, "garmin", [{ id: "1", kind: "strength_training", name: "", day: "2026-12-24", text: "gym", values: [...seen("barbell_bench_press", "bench_press", "muscle_chest", 4, 60), ...seen("barbell_deadlift", "deadlift", "muscle_thighs", 4, 140)] }], true);
  const [message] = await store.pending();
  const saved = await save(store, { messages: [message!.id], entries: [{ type: "musculation", title: "Haut", planned_id: now }] });
  const asked = saved.ask_what_the_watch_saw as { entry_id: number; seen: string; probably: string }[];
  assert.deepEqual(asked.map((a) => a.probably), ["développé couché", "presse à cuisses"]);
  const id = asked[0]!.entry_id;
  const look = async () => ((await show(store, "entry", id)) as { compared: { done: { name: string } | null; maybe: { name: string; as: string } | null }[] }).compared.at(-1)!;
  const before = await look();
  assert.deepEqual([before.done, before.maybe!.as], [null, "presse à cuisses"]);
  await save(store, { exercises: [{ entry_id: id, was: before.maybe!.name, is: before.maybe!.as }] }, "person");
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
  await save(store, { documents: [{ kind: "constraints", title: "C", body: "Rien", load: "always" }, { kind: "assessment", title: "Bilan", body: "Bien.", load: "session" }] });
  assert.doesNotMatch(await essential(store), /Your word on the Me screen/);
  on("2027-01-02");
  assert.match(await essential(store), /Your word on the Me screen dates from/);
});

test("the program fills each week by itself, and a change stays in its own week", async () => {
  const { store, on } = await fakeStore();
  await save(store, { program: { title: "Week", sessions: [{ title: "Push", type: "gym", days: [1, 4] }, { title: "Legs", type: "gym", days: [5], exercises: [{ name: "squat", sets: 4 }] }] } });
  const seen = async (from?: string) => (await week(store, from)).items.map((x) => [x.title, x.start.slice(8), x.state, x.usual?.slice(8) ?? "", x.why]);
  assert.deepEqual(await seen(), [["Push", "21", "unknown", "", ""], ["Push", "24", "planned", "", ""], ["Legs", "25", "planned", "", ""]], "nothing is assumed of a past day nobody planned");
  assert.match(await essential(store), /shows these sessions of the program this week[^\n]*Push[^\n]*Legs/);

  await save(store, { planned: [
    { title: "Push", type: "gym", start: "2026-12-24", silence: "done", said: "cancelled", why: "Sore foot" },
    { title: "Legs", type: "gym", start: "2026-12-27", silence: "done", why: "Christmas" },
  ] });
  assert.deepEqual((await seen()).slice(0, 3), [["Push", "21", "unknown", "", ""], ["Legs", "27", "planned", "25", "Christmas"]], "what was taken out does not show");
  const { week: days } = await page(store);
  assert.deepEqual(days.map((d) => d.planned.map((p) => p.state)).slice(3), [[], [], [], ["planned"]]);
  assert.doesNotMatch(await essential(store), /shows these sessions/);
  assert.deepEqual((await seen("2026-12-28")).map((x) => x.slice(1)), [["28", "planned", "", ""], ["31", "planned", "", ""], ["01", "planned", "", ""]], "the next week is as usual");

  await save(store, { events: [{ title: "Flu", start: "2026-12-28", end: "2027-01-01", effect: "pause" }] });
  assert.deepEqual([await seen("2026-12-28"), (await week(store, "2026-12-28")).adjusted], [[], true]);
  await save(store, { program: { why: "Over", to: "2027-01-03" } });
  assert.deepEqual(await seen("2027-01-04"), [], "a program that is over fills nothing");
  on("2026-12-27");
  const [legs] = (await week(store)).items.filter((x) => x.title === "Legs");
  assert.equal(legs!.adapted, false);
  await save(store, { adjust: [{ planned_id: legs!.id!, was: "squat", is: { sets: 2 } }] });
  assert.equal((await week(store)).items.find((x) => x.title === "Legs")!.adapted, true);
});

test("the coach sees the picture an exercise has, next to others close to it", async () => {
  const { store } = await fakeStore();
  await save(store, { exercise_cards: [{ name: "rowing sur banc", picture: "dumbbell incline row" }] });
  const { chosen, others } = await picturesFor(store, "rowing sur banc");
  assert.equal(chosen, "Dumbbell_Incline_Row");
  assert.ok(others.length > 1 && others.length <= 4 && !others.includes(chosen!));
  assert.ok((await picturesFor(store, "rowing sur banc", "hip thrust")).others[0]!.includes("Hip_Thrust"));
  assert.deepEqual(await picturesFor(store, "zzz"), { chosen: null, others: [] });
});

test("what was done is told apart from what was said, whatever the sport", async () => {
  const { store, ids } = await fakeStore();
  const day = "2026-12-22";
  await save(store, {
    measures: [{ name: "rounds", unit: "", daily: "sum" }, { name: "calories", unit: "kcal", daily: "sum" }, { name: "weight", unit: "kg", daily: "mean" }],
    program: { title: "Week", sessions: [{ title: "Club", type: "savate" }] },
    entries: [
      { type: "Savate", title: "Sparring", day, measures: [{ name: "rounds", value: 5 }] }, { type: "climbing", title: "Wall", day, measures: [{ name: "rounds", value: 5, group: 1 }] },
      { type: "meal", title: "Lunch", day, measures: [{ name: "calories", value: 700 }] }, { type: "weighing", title: "Scale", day, measures: [{ name: "weight", value: 70 }] }, { type: "note", title: "Tired", day },
    ],
  });
  const { entries } = (await page(store)).week.find((d) => d.day === day)!;
  assert.deepEqual(entries.filter((e) => e.activity).map((e) => e.title).sort(), ["Sparring", "Wall"]);
  assert.deepEqual((await lived(store)).items.filter((x) => x.start === day && x.start === x.end).map((x) => [x.title, x.state]).sort(), [["Sparring", "confirmed"], ["Wall", "confirmed"]], "the program shows it too");
  const [photo] = ids(await save(store, { planned: [{ title: "Front and side", type: "photo", start: day, silence: "optional" }] }), "planned");
  await save(store, { entries: [{ type: "photo", title: "Front and side", day, planned_id: photo! }, { type: "body", title: "Tape", day, measures: [1, 2].map((group) => ({ name: "weight", value: 70, group })) }, { type: "savate", title: "Your records, from memory", day, measures: [{ name: "rounds", value: 12, group: 1 }] }] });
  assert.deepEqual((await lived(store)).items.filter((x) => x.start === day && x.start === x.end).map((x) => x.title).sort(), ["Sparring", "Wall"], "a photo, a tape measure or a record from memory is no session");
  assert.equal((await lived(store, "2026-12-28")).items.some((x) => x.entry_id !== null), false);
  await save(store, { planned: [{ title: "Run", type: "running", start: "2026-12-21", end: "2026-12-27", silence: "done" }] });
  const { id } = (await lived(store)).items.find((x) => x.title === "Run")!;
  await save(store, { entries: [{ type: "running", title: "Run", day, planned_id: id! }] });
  assert.deepEqual((await lived(store)).items.filter((x) => x.title === "Run").map((x) => [x.id, x.start, x.end]), [[id, day, day]], "once, the day it was done");
});
