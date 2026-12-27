import assert from "node:assert/strict";
import { lived } from "../src/server/training/done.ts";
import { test } from "node:test";
import { essential, more } from "../src/server/coach/context.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { page } from "../src/server/page/page.ts";
import { signals } from "../src/server/progress/signals.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { allCards, known, picturesFor } from "../src/server/training/cards.ts";
import { lastDay, stateOf } from "../src/server/training/days.ts";
import { type Did, FIGURES } from "../src/server/training/names.ts";
import { closePictures, pictureOf, readPicture } from "../src/server/training/pictures.ts";
import { week } from "../src/server/training/session.ts";
import { momentPage, routinePage } from "../src/server/page/moment.ts";
import { fakeStore } from "./helpers.ts";


const PUSH = [
  { name: "développé couché", sets: 4, reps: [8, 12] as [number, number], load: 60, rest: 90, gear: "barre" },
  { name: "pec fly", sets: 3, reps: 10, circuit: "A" },
  { name: "rowing sur banc", sets: 3, reps: 10, circuit: "A", rest: 120 },
  { name: "presse à cuisses", sets: 4, reps: 10, load: 140, or: [{ name: "leg curl", load: 80 }, "squat"], pick: 2, more: { tempo: "3-1-1" } },
];

/** Thursday 24 December, with the program and its session of the day. */
async function setup() {
  const fake = await fakeStore();
  const saved = await save(fake.store, {
    moments: [
      { activity: "musculation", title: "Haut", day: "2026-12-24", status: "planned", routine: "Haut" },
      { activity: "musculation", title: "Haut", day: "2026-12-31", routine: "Haut" },
    ],
    notes: [{ topic: "program", title: "Force", text: "" }],
    routines: [
      {
        title: "Haut",
        activity: "musculation",
        days: [4],
        aim: "Pecs",
        steps: PUSH,
        figures: { duration: 60 },
      },
      { title: "Footing", activity: "course à pied", or_days: [6, 7] },
    ],
  });
  const [now, later] = fake.ids(saved, "moments") as [number, number];
  const names = async (id: number) => (await fake.store.plannedById([id]))[0]!.exercises.map((e) => e.name);
  return { ...fake, now, later, names };
}

test("a session opens with everything needed in front of the machine", async () => {
  const { store, now } = await setup();
  await save(store, {
    labels: [
      { kind: "measure", name: "charge", unit: "kg", daily: "max" },
      {
        kind: "exercise",
        name: "rowing sur banc",
        in: { muscle: ["dos"] },
        card: { gear: "haltères", per_hand: true, picture: "dumbbell incline row", more: { banc: "cran 3" } },
      },
    ],
    moments: [
      { activity: "musculation", title: "Haut", day: "2026-12-10", of: { "développé couché": [{ charge: 62.5 }] }, routine: null },
      { activity: "musculation", title: "Haut", day: "2026-12-17", of: { "développé couché": [{ charge: 57.5 }] }, routine: null },
    ],
  });
  const { blocks, aim, duration } = (await momentPage(store, now)).session!;
  assert.deepEqual([aim, duration, blocks.map((b) => b.steps.length)], ["Pecs", "1 h", [1, 2, 1]]);
  const bench = blocks[0]!.steps[0]!.options[0]!;
  assert.deepEqual([bench.last?.load, bench.record?.load, bench.usual, bench.muscles, bench.picture !== null], [57.5, 62.5, 57.5, ["pectoraux"], true]);
  const row = blocks[1]!.steps[1]!.options[0]!;
  assert.deepEqual([row.gear, row.per_hand, row.muscles, row.more, row.picture], ["haltères", true, ["dos"], { banc: "cran 3" }, "Dumbbell_Incline_Row"]);
  const { pick, options } = blocks[2]!.steps[0]!;
  assert.deepEqual([pick, options.map((o) => [o.name, o.sets, o.load])], [2, [["presse à cuisses", 4, 140], ["leg curl", 4, 80], ["squat", 4, undefined]]]);
  assert.match(await more(store), /circuit A[\s\S]*2 of: presse à cuisses or leg curl \(4 sets of 10 reps, 80 kg\)[\s\S]*tempo: 3-1-1/);
  await assert.rejects(routinePage(store, 9), /no longer in the program/);
});

test("the card of an exercise keeps the person's name, compares only the same gear, and can be removed", async () => {
  const { store, ids } = await fakeStore();
  const saved = await save(store, {
    labels: [
      { kind: "measure", name: "charge", unit: "kg", daily: "max" },
      { kind: "exercise", name: "leg press" },
      { kind: "exercise", name: "leg press", card: { gear: "presse inclinée", load: 140 } },
    ],
    moments: [
      { log: "gym", title: "Jambes", day: "2026-12-10", of: { "leg press": { charge: 200 } } },
      { log: "gym", title: "Jambes", day: "2026-12-17", of: { "leg press": { charge: 140 } } },
    ],
  });
  await save(store, {
    labels: [{ kind: "exercise", name: "leg press", rename: "ma presse" }],
    moments: [{ id: ids(saved, "moments")[0]!, of: { "leg press": { gear: "presse horizontale" } } }],
  });
  const cards = (await allCards(store, [])) as { name: string; record: { load: number }; also: string[]; load: number }[];
  assert.deepEqual(cards.map((c) => [c.name, c.record.load, c.also, c.load]), [["ma presse", 140, ["leg press"], 140]]);
  await save(store, { labels: [{ kind: "exercise", name: "leg press", card: { load: null, note: "Dos bien collé" } }] });
  assert.deepEqual((await store.db.all("SELECT name, card->'load' AS load, card->>'note' AS note FROM label WHERE kind = 'exercise' AND card->'on' IS NULL")), [{ name: "ma presse", load: null, note: "Dos bien collé" }]);
  await assert.rejects(save(store, { labels: [{ kind: "exercise", name: "ma presse", remove: true }] }), /still names something/);
  assert.match(JSON.stringify(await save(store, { labels: [{ kind: "exercise", name: "truc", card: { picture: "banana cable fly thing" } }] })), /pictures_not_found.*Fly/i);
});

test("one exercise changes for a day, or in the program and the sessions to come", async () => {
  const { store, now, later, names } = await setup();
  await save(store, { moments: [
    { id: now, steps: { pompes: { instead_of: "développé couché" } } },
    { id: now, steps: { "pec fly": null } },
    { id: now, steps: { gainage: { reps: 60, unit: "s", after: "pompes" } } },
  ] });
  assert.deepEqual(await names(now), ["pompes", "gainage", "rowing sur banc", "presse à cuisses"]);
  const [day] = await store.plannedById([now]);
  assert.deepEqual(day!.exercises[0], { name: "pompes", sets: 4, reps: [8, 12], rest: 90 }, "the load and the gear were those of the other one");
  assert.equal((await names(later))[0], "développé couché");
  assert.equal((await store.agreedSessions())[0]!.exercises!.length, 4);

  await assert.rejects(save(store, { routines: [{ title: "Haut", steps: { "presse à cuisses": { load: 150 } } }] }), /why/);
  const saved = await save(store, { routines: [{ title: "haut", steps: { "presse à cuisses": { load: 150 } }, why: "Tu passes 140 facilement." }] });
  assert.deepEqual((saved.planned_changed as number[]).toSorted(), [now, later].toSorted());
  for (const id of [now, later]) assert.equal((await store.plannedById([id]))[0]!.exercises.at(-1)!.load, 150);
  assert.equal((await names(now))[0], "pompes", "what was particular to the day stays");
  await assert.rejects(save(store, { routines: [{ title: "Haut", steps: { vélo: null }, why: "x" }] }), /There are: développé couché/);
});

test("an alternative changes alone, and keeps the exercise it stands for", async () => {
  const { store, now } = await setup();
  const press = async () => (await store.plannedById([now]))[0]!.exercises.at(-1)!;
  await save(store, { moments: [{ id: now, steps: { "leg curl": { load: 85 } } }, { id: now, steps: { fentes: { instead_of: "squat", load: 16 } } }] });
  assert.deepEqual([(await press()).load, (await press()).or], [140, [{ name: "leg curl", load: 85 }, { name: "fentes", load: 16 }]]);
  await save(store, { moments: [{ id: now, steps: { fentes: null } }] });
  assert.deepEqual([(await press()).name, (await press()).or], ["presse à cuisses", [{ name: "leg curl", load: 85 }]]);
});

test("two cards never share a name", async () => {
  const { store } = await fakeStore();
  await save(store, { labels: [{ kind: "exercise", name: "leg press", card: { load: 140 } }, { kind: "exercise", name: "hack squat", card: { load: 80 } }] });
  await assert.rejects(save(store, { labels: [{ kind: "exercise", name: "hack squat", rename: "leg press" }] }), /already called "leg press"/);
});

test("sets that differ keep a line each, and the heaviest speak for the exercise", async () => {
  const { store, on, ids } = await fakeStore();
  on("2026-12-10");
  const line = (sets: number, reps: number, load: number) => ({ name: "développé couché", sets, reps, load });
  const pyramid = [line(1, 12, 60), line(1, 10, 70), line(2, 8, 80)];
  await save(store, { routines: [{ title: "Haut", activity: "musculation", days: [4], steps: [...pyramid, { name: "rowing", sets: 3, reps: 10 }] }] });
  const today = async (more: object = {}) => {
    const saved = await save(store, { moments: [{ routine: "Haut", as_planned: true, status: "done", ...more }] });
    const { compared } = (await show(store, "moment", ids(saved, "moments")[0]!)) as { compared: { done: Did[] }[] };
    const { last } = (await known(store))({ name: "développé couché" });
    return [compared.map((c) => c.done.map((d) => [d.sets, d.reps, d.load])), [last!.sets, last!.reps, last!.load]];
  };
  assert.deepEqual(await today(), [[[[1, 12, 60]], [[1, 10, 70]], [[2, 8, 80]], [[3, 10, null]]], [2, 8, 80]]);
  assert.doesNotMatch((await signals(store)).join(), /Lifted more/, "the lighter sets are as planned");

  on("2026-12-17");
  await assert.rejects(today({ of: { "développé couché": { load: 85 } } }), /several lines.*give all of them/);
  await assert.rejects(save(store, { routines: [{ title: "Haut", steps: { "développé couché": { load: 85 } } }] }), /several lines.*whole list/);
  const heavier = { of: { "développé couché": [{ reps: 12, load: 60 }, { reps: 10, load: 70 }, { reps: 8, load: 85 }, { reps: 8, load: 85 }, { reps: 6, load: 85 }] } };
  assert.deepEqual(await today(heavier), [[[[1, 12, 60]], [[1, 10, 70]], [[2, 8, 85], [1, 6, 85]], [[3, 10, null]]], [3, 7, 85]]);

  on("2026-12-24");
  assert.deepEqual((await today())[0], [[[1, 12, 60]], [[1, 10, 70]], [[2, 8, 85]], [[3, 10, null]]], "only the heaviest go by what they lifted last");
  const { moments: [id] } = (await save(store, { moments: [{ routine: "Haut", day: "2026-12-24", as_planned: true, of: { "développé couché": null } }] })) as { moments: number[] };
  assert.deepEqual(((await show(store, "moment", id!)) as { compared: { done: Did[] }[] }).compared.map((c) => c.done.length), [0, 0, 0, 1], "taken out, with all its lines");
});

test("a session that took place keeps the content it had", async () => {
  const { store, now, later, on, names } = await setup();
  on("2026-12-26");
  await save(store, { routines: [
    {
      title: "Haut",
      days: null,
      or_days: null,
      times: null,
      when: null,
      group: null,
      optional: false,
      aim: null,
      how: null,
      steps: [{ name: "tractions" }],
      figures: null,
      why: "Plus court.",
    },
    { title: "Footing", ended: true, why: "Plus court." },
  ] });
  assert.equal((await names(now)).length, 4);
  assert.deepEqual(await names(later), ["tractions"]);
  await save(store, { routines: [
    {
      title: "Boxe",
      activity: "other",
      days: null,
      or_days: null,
      times: null,
      when: null,
      group: null,
      optional: false,
      aim: null,
      how: null,
      steps: null,
      figures: null,
      why: "Autre chose.",
    },
    { title: "Haut", ended: true, why: "Autre chose." },
  ] });
  assert.deepEqual(await names(later), ["tractions"]);
});

test("the week lists every session once, whatever its day", async () => {
  const { store, now } = await setup();
  await save(store, { moments: [{ activity: "natation", title: "Piscine", day: "2026-12-22", status: "planned", routine: null }] });
  const { items } = await week(store);
  assert.deepEqual(items.map((x) => [x.title, x.agreed !== null, x.laid, x.state, x.exercises.length]), [["Piscine", false, false, "assumed", 0], ["Haut", true, false, "planned", 4], ["Footing", true, true, "planned", 0]]);
  assert.equal(items[1]!.told, false);
  await save(store, { moments: [{ id: now, status: "done" }] });
  assert.equal((await week(store)).items[1]!.state, "done");
});

test("something to think of is no session: it is told apart and counts for nothing", async () => {
  const { store } = await setup();
  await save(store, { moments: [{ log: "Note", title: "Photo", day: "2026-12-22", status: "planned" }] });
  assert.deepEqual((await week(store)).items.filter((x) => x.kind === "log").map((x) => x.title), ["Photo"]);
  assert.ok(!(await store.activeDays("2026-12-22", "2026-12-22")).length);
});

test("an optional session whose day is over was not done, and can still be ticked", async () => {
  const { store } = await fakeStore();
  await save(store, {
    notes: [{ topic: "program", title: "Week", text: "" }],
    routines: [
      { title: "HIIT", activity: "other", or_days: [2], optional: true },
      { title: "Swim", activity: "other", or_days: [2, 7], optional: true },
      { title: "Run", activity: "other", or_days: [2] },
    ],
  });
  const { items, today } = await week(store);
  assert.deepEqual(items.map((x) => [x.title, stateOf(x, today), lastDay(x)]), [["HIIT", "missed", "2026-12-22"], ["Swim", "planned", "2026-12-27"], ["Run", "planned", "2026-12-22"]]);
});

test("what a watch gets wrong is suggested from the session, never assumed", async () => {
  const { store, now } = await setup();
  const seen = (subject: string, of: string, part: string, sets: number, load: number) => [
    { ...FIGURES.sets, subject, of, part, value: sets }, { ...FIGURES.reps, subject, of, value: sets * 10 }, { ...FIGURES.load, subject, of, value: load },
  ];
  await saveActivities(store, "garmin", [{ id: "1", kind: "strength_training", name: "", day: "2026-12-24", text: "gym", values: [...seen("barbell_bench_press", "bench_press", "muscle_chest", 4, 60), ...seen("barbell_deadlift", "deadlift", "muscle_thighs", 4, 140)] }], true);
  const saved = await save(store, { moments: [{ id: now, status: "done" }] });
  const asked = saved.ask_what_the_watch_saw as { moment: number; seen: string; probably: string }[];
  assert.deepEqual(asked.map((a) => a.probably), ["développé couché", "presse à cuisses"]);
  const id = asked[0]!.moment;
  const look = async () => ((await show(store, "moment", id)) as { compared: { done: { name: string }[]; maybe: { name: string; as: string } | null }[] }).compared.at(-1)!;
  const before = await look();
  assert.deepEqual([before.done, before.maybe!.as], [[], "presse à cuisses"]);
  await save(store, { moments: [{ id, of: { "presse à cuisses": { instead_of: before.maybe!.name } } }] }, "person");
  assert.deepEqual([(await look()).done[0]?.name, (await look()).maybe], ["presse à cuisses", null]);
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
  await save(store, { notes: [
    { topic: "constraints", title: "C", text: "Rien", recall: "always" },
    { topic: "assessment", title: "Bilan", text: "Bien.", recall: "session" },
  ] });
  assert.doesNotMatch(await essential(store), /Your word on the Me screen/);
  on("2027-01-02");
  assert.match(await essential(store), /Your word on the Me screen dates from/);
});

test("the program fills each week by itself, and a change stays in its own week", async () => {
  const { store, on } = await fakeStore();
  await save(store, {
    notes: [{ topic: "program", title: "Week", text: "" }],
    routines: [{ title: "Push", activity: "gym", days: [1, 4] }, { title: "Legs", activity: "gym", days: [5], steps: [{ name: "squat", sets: 4 }] }],
  });
  const seen = async (from?: string) => (await week(store, from)).items.map((x) => [x.title, x.start.slice(8), x.state, x.why]);
  const adjusted = async (from?: string) => (await week(store, from)).adjusted;
  assert.deepEqual([await seen(), await adjusted()], [[["Push", "24", "planned", ""], ["Legs", "25", "planned", ""]], false], "nothing is laid on a day that was over");

  await save(store, { moments: [
    { activity: "gym", title: "Push", day: "2026-12-24", status: "cancelled", why: "Sore foot", routine: "Push" },
    { activity: "gym", title: "Legs", day: "2026-12-27", why: "Christmas", routine: "Legs" },
  ] });
  assert.deepEqual([await seen(), await adjusted()], [[["Legs", "27", "planned", "Christmas"]], true], "what was taken out does not show");
  const { week: days } = await page(store);
  assert.deepEqual(days.map((d) => d.planned.map((p) => p.state)).slice(3), [[], [], [], ["planned"]]);
  assert.deepEqual([await seen("2026-12-28"), await adjusted("2026-12-28")], [[["Push", "28", "planned", ""], ["Push", "31", "planned", ""], ["Legs", "01", "planned", ""]], false], "the next week is as usual");

  await save(store, { moments: [{ title: "Flu", event: "other", start: "2026-12-28", end: "2027-01-01", effect: "pause" }] });
  assert.deepEqual([await seen("2026-12-28"), await adjusted("2026-12-28")], [[], true]);
  assert.deepEqual(await seen("2027-01-04"), [], "further, the program is the plan");
  on("2026-12-27");
  const [legs] = (await week(store)).items.filter((x) => x.title === "Legs");
  assert.equal(legs!.adapted, false);
  await save(store, { moments: [{ id: legs!.id, steps: { squat: { sets: 2 } } }] });
  assert.equal((await week(store)).items.find((x) => x.title === "Legs")!.adapted, true);
});

test("the last four weeks show every session on its day, planned or not, and this week says the same as its strip", async () => {
  const { store, on } = await fakeStore();
  on("2026-12-14");
  await save(store, { routines: [{ title: "Run", activity: "run", times: 1 }, { title: "Yoga", activity: "yoga", days: [3], optional: true }] });
  on("2026-12-24");
  await save(store, { moments: [
    { activity: "climbing", title: "Hall", day: "2026-12-05", figures: { durée: 60 } },
    { activity: "hike", title: "Ridge", start: "2026-12-21", end: "2026-12-22", figures: { durée: 600 } },
    { activity: "swim", title: "Pool", day: "2026-12-25" },
    { activity: "gym", title: "Legs", day: "2026-12-23", status: "cancelled" },
    { meal: "dinner", day: "2026-12-23", text: "Pasta" },
    { log: "photo", title: "Shoes", day: "2026-12-26", status: "planned" },
  ] });
  const { calendar, week: days } = await page(store);
  assert.deepEqual([calendar.length, calendar[0]!.day, calendar.at(-1)!.day], [28, "2026-11-30", "2026-12-27"]);
  assert.deepEqual(calendar.flatMap((d) => d.sessions.map((x) => [d.day.slice(5), x.title, x.state])), [
    ["12-05", "Hall", "done"],
    ["12-16", "Yoga", "missed"],
    ["12-20", "Run", "assumed"],
    ["12-21", "Ridge", "done"],
    ["12-22", "Ridge", "done"],
    ["12-23", "Yoga", "missed"],
    ["12-25", "Pool", "planned"],
  ], "free within this week, the run has no day yet");
  assert.deepEqual(days.map((d) => d.day), calendar.slice(-7).map((d) => d.day));
});

test("the coach sees the picture an exercise has, next to others close to it", async () => {
  const { store } = await fakeStore();
  await save(store, { labels: [{ kind: "exercise", name: "rowing sur banc", card: { picture: "dumbbell incline row" } }] });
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
    labels: [
      { kind: "measure", name: "rounds", unit: "", daily: "sum" },
      { kind: "measure", name: "calories", unit: "kcal", daily: "sum" },
      { kind: "measure", name: "weight", unit: "kg", daily: "mean" },
    ],
    moments: [
      { activity: "Savate", title: "Sparring", day, figures: { rounds: 5 }, routine: null },
      { activity: "climbing", title: "Wall", day, figures: { rounds: 5 }, routine: null },
      { meal: "meal", title: "Lunch", day, figures: { calories: 700 } },
      { log: "weighing", title: "Scale", day, figures: { weight: 70 } },
      { log: "note", title: "Tired", day },
    ],
    notes: [{ topic: "program", title: "Week", text: "" }],
    routines: [{ title: "Club", activity: "savate" }],
  });
  const { entries } = (await page(store)).week.find((d) => d.day === day)!;
  assert.deepEqual(entries.filter((e) => e.kind === "activity").map((e) => e.title).sort(), ["Sparring", "Wall"]);
  assert.deepEqual((await lived(store)).items.filter((x) => x.start === day && x.start === x.end).map((x) => [x.title, x.state]).sort(), [["Sparring", "done"], ["Wall", "done"]], "the program shows it too");
  const [photo] = ids(await save(store, { moments: [{ log: "photo", title: "Front and side", day, status: "planned", optional: true }] }), "moments");
  await save(store, { moments: [
    { id: photo!, status: "done", day },
    { log: "body", title: "Tape", day, figures: { weight: 70 } },
    { log: "records", title: "Your records, from memory", day, figures: { rounds: 12 } },
  ] });
  assert.deepEqual((await lived(store)).items.filter((x) => x.start === day && x.start === x.end).map((x) => x.title).sort(), ["Sparring", "Wall"], "a photo, a tape measure or a record from memory is no session");
  assert.equal((await lived(store, "2026-12-28")).items.some((x) => x.told), false);
  await save(store, { moments: [{ activity: "running", title: "Run", start: "2026-12-21", end: "2026-12-27", status: "planned", routine: null }] });
  const { id } = (await lived(store)).items.find((x) => x.title === "Run")!;
  await save(store, { moments: [{ id: id!, status: "done", day }] });
  assert.deepEqual((await lived(store)).items.filter((x) => x.title === "Run").map((x) => [x.id, x.start, x.end]), [[id, day, day]], "once, the day it was done");
});
