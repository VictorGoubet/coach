import assert from "node:assert/strict";
import { test } from "node:test";
import { forget } from "../src/server/memory/forget.ts";
import { list } from "../src/server/memory/list.ts";
import { show } from "../src/server/memory/show.ts";
import type { SaveInput } from "../src/server/memory/grammar.ts";
import { save } from "../src/server/memory/save.ts";
import type { Store } from "../src/server/data/store.ts";
import { page } from "../src/server/page/page.ts";
import { stats } from "../src/server/progress/stats.ts";
import { trends } from "../src/server/progress/trends.ts";
import type { Activity } from "../src/server/data/model.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { JPEG, fakeStore } from "./helpers.ts";

type Answer = { save: number; moments: number[]; notes: number[]; choices: Record<number, number[]>; planned_changed: number[] } & Record<string, unknown>;

/** A Wednesday, with a program of two sessions and what they measure. */
async function started() {
  const world = await fakeStore();
  const { store } = world;
  world.on("2027-01-06");
  const write = async (input: SaveInput) => (await save(store, input)) as Answer;
  await write({ person: { language: "fr", timezone: "Europe/Paris" } });
  await write({
    labels: [{ kind: "measure", name: "blocs réussis", unit: "", daily: "sum" }],
    routines: [
      { title: "Haut du corps", activity: "musculation", days: [3], figures: { durée: 60 }, steps: [{ name: "développé couché", sets: 4, reps: 8, load: 60 }, { name: "hip thrust", or: ["leg curl"], sets: 3, reps: 10, load: 80 }, { name: "tractions", sets: 3, reps: 6 }] },
      { title: "Footing", activity: "course à pied", days: [6], figures: { distance: 8 } },
    ],
  });
  const figures = async (id: number) =>
    (await store.db.all<{ name: string; of: string | null; part: number | null; value: number; low: number | null; high: number | null; trust: string }>(
      "SELECT m.name, o.name AS of, v.part, v.value, v.low, v.high, v.trust FROM value v JOIN label m ON m.id = v.measure LEFT JOIN label o ON o.id = v.of WHERE v.moment = ? ORDER BY v.id", id,
    )).map((v) => [v.of, v.name, v.low === null ? v.value : [v.low, v.high], ...(v.part === null ? [] : [v.part]), ...(v.trust === "told" ? [] : [v.trust])]);
  const row = (id: number) => store.db.get<Record<string, unknown>>("SELECT * FROM moment WHERE id = ?", id);
  return { ...world, write, figures, row };
}

test("A session done as planned, but for three things", async () => {
  const { write, figures, row } = await started();
  const { moments: [id] } = await write({ moments: [{ routine: "Haut du corps", day: "2027-01-06", status: "planned" }] });
  const said = await write({ moments: [{ id: id!, status: "done", as_planned: true, text: "Bonne énergie.", of: { "développé couché": { load: 65 }, "leg curl": { instead_of: "hip thrust" }, tractions: null } }] });
  assert.deepEqual(await figures(id!), [
    ["développé couché", "séries par exercice", 4], ["développé couché", "répétitions par exercice", 32], ["développé couché", "charge max par exercice", 65],
    ["leg curl", "séries par exercice", 3], ["leg curl", "répétitions par exercice", 30],
  ]);
  assert.deepEqual(said.noted_as_planned, [{ moment: id, exercises: ["développé couché, 4 sets, 32 reps in all, 65 kg", "leg curl, 3 sets, 30 reps in all"] }]);
  const now = (await row(id!))!;
  assert.deepEqual([now.status, now.text, now.title, now.done_on], ["done", "Bonne énergie.", null, null]);
});

test("Sets that differ, in a sport nobody knew", async () => {
  const { write, figures, store } = await started();
  const said = await write({ moments: [{ activity: "escalade", title: "Bloc en salle", figures: { "blocs réussis": 11, durée: 95 }, of: { "traction lestée": [{ load: 10, reps: 5 }, { load: 15, reps: 3 }] } }] });
  assert.deepEqual(await figures(said.moments[0]!), [
    [null, "blocs réussis", 11], [null, "durée", 95],
    ["traction lestée", "séries par exercice", 1, 1], ["traction lestée", "charge max par exercice", 10, 1], ["traction lestée", "répétitions par exercice", 5, 1],
    ["traction lestée", "séries par exercice", 1, 2], ["traction lestée", "charge max par exercice", 15, 2], ["traction lestée", "répétitions par exercice", 3, 2],
  ]);
  assert.deepEqual(said.types_without_layout, ["escalade"]);
  const [entry] = await store.entriesById(said.moments);
  assert.deepEqual([entry!.type, entry!.title, entry!.day], ["escalade", "Bloc en salle", "2027-01-06"]);
});

test("A meal is worth the sum of its dishes, unless they gave the figure of all of it", async () => {
  const { write, figures, store } = await started();
  await write({ labels: [{ kind: "dish", name: "curry de pois chiches", also: ["curry"], card: { portion: "une assiette" }, figures: { calories: [500, 700], protéines: 25 } }] });
  const { moments: [id] } = await write({ moments: [{ meal: "dîner", of: { "curry de pois chiches": { portions: 1.5 }, yaourt: { calories: [80, 120] } }, whole_day: true }] });
  const whole = async () => (await figures(id!)).filter(([of]) => of === null);
  assert.deepEqual(await whole(), [[null, "calories", [830, 1170], "estimated"], [null, "protéines", [37.5, 37.5], "estimated"]]);
  assert.equal((await store.coverage("2027-01-06", "2027-01-06")).get("2027-01-06"), "complete");
  // A portion corrected: the sum follows. The card corrected: a day that is over keeps what it was worth.
  await write({ moments: [{ id: id!, of: { curry: { portions: 1 } } }] });
  assert.deepEqual((await whole())[0], [null, "calories", [580, 820], "estimated"]);
  await write({ moments: [{ id: id!, of: { curry: { portions: 2 } } }] });
  await write({ moments: [{ id: id!, of: { curry: { protéines: 70 } } }] });
  assert.deepEqual((await whole()).map(([, name, value]) => [name, value]), [["calories", [1080, 1520]], ["protéines", [70, 70]]], "one figure corrected keeps the portions");
  await write({ moments: [{ id: id!, of: { curry: null } }] });
  await write({ moments: [{ id: id!, of: { curry: { portions: 1 } } }] });
  await write({ labels: [{ kind: "dish", name: "curry", figures: { calories: 900 } }] });
  assert.deepEqual((await whole())[0], [null, "calories", [580, 820], "estimated"]);
  await write({ moments: [{ id: id!, figures: { calories: 1000 } }] });
  await write({ moments: [{ id: id!, of: { yaourt: null } }] });
  assert.deepEqual((await whole())[0], [null, "calories", 1000]);
  await assert.rejects(write({ moments: [{ meal: "dîner", of: { tajine: { portions: 1 } } }] }), /No dish is called "tajine".*curry de pois chiches/s);
});

test("A pain, and the session it changes", async () => {
  const { write, store, row } = await started();
  const { moments: [id] } = await write({ moments: [{ routine: "Haut du corps", day: "2027-01-07", status: "planned" }] });
  const said = await write({
    moments: [{ event: "douleur", title: "Genou gauche", end: null, effect: "adapt", back_on: "2027-01-08", ask: "Et ton genou ?", of: { "genou gauche": { douleur: 6 } } }, { id: id!, status: "cancelled", why: "Genou" }],
  });
  const [event] = await store.events();
  assert.deepEqual(event!.pain, { place: "genou", side: "left", levels: [{ day: "2027-01-06", level: 6 }] });
  assert.deepEqual([event!.end, event!.effect, event!.ask_on, event!.ask], [null, "adapt", "2027-01-08", "Et ton genou ?"]);
  assert.deepEqual([(await row(id!))!.status, (await row(id!))!.why], ["cancelled", "Genou"]);
  assert.ok(Array.isArray(said.sessions_during));
  // Another day, another figure. The side can be said the other way round.
  await write({ moments: [{ id: said.moments[0]!, day: "2027-01-05", of: { "genou à gauche": { douleur: 3 } } }] });
  assert.deepEqual((await store.events())[0]!.pain!.levels.map((l) => l.level).toSorted(), [3, 6]);
});

test("The program changes: an exercise, then a new session one week out of two", async () => {
  const { write, store } = await started();
  const { moments } = await write({ moments: [{ routine: "Haut du corps", day: "2027-01-05", status: "done", as_planned: true }, { routine: "Haut du corps", day: "2027-01-13", status: "planned" }] });
  const at = (day: string) => store.db.all("UPDATE routine SET from_day = ? WHERE from_day = '2027-01-06'", day);
  await at("2027-01-01");
  const said = await write({
    routines: [
      { title: "Haut du corps", steps: { "développé couché": { load: 65 } }, why: "Tu passes 4 séries de 8 sans forcer." },
      { title: "Jambes B", activity: "musculation", days: [2], every: 2, first: "2027-01-11", figures: { durée: [45, 60] } },
    ],
  });
  assert.deepEqual(said.planned_changed, [moments[1]]);
  const [ahead] = await store.plannedById([moments[1]!]);
  assert.equal(ahead!.exercises[0]!.load, 65);
  // What is over followed the session as it was.
  const versions = await store.versionsOf("Haut du corps");
  assert.deepEqual(versions.map((v) => [v.from, v.session.exercises![0]!.load]), [["2027-01-06", 65], ["2027-01-01", 60]]);
  const legs = (await store.routines()).find((r) => r.title === "Jambes B")!;
  assert.deepEqual([legs.every, legs.days, legs.turn, legs.figures.map((v) => [v.low, v.high])], [2, [2], Math.round((Date.parse("2027-01-11") - Date.parse("1970-01-05")) / 6048e5) % 2, [[45, 60]]]);
  await assert.rejects(write({ routines: [{ title: "Footing", days: [7] }] }), /Say why the program changes/);
  await assert.rejects(write({ routines: [{ title: "Footing", steps: { squatt: { load: 5 } }, why: "x" }] }), /No exercise is called "squatt"/);
});

test("A day that depends on how they are, then the way it went", async () => {
  const { write, store, figures, row } = await started();
  const said = await write({
    moments: [{ activity: "natation", title: "Selon ton épaule", day: "2027-01-08", choices: [{ if: "l'épaule va bien", activity: "natation", title: "2 km", planned: { distance: 2 } }, { if: "elle fait mal", activity: "repos" }] }],
  });
  const [id] = said.moments;
  const [far, rest] = said.choices[id!]!;
  assert.equal((await store.plannedById([id!]))[0]!.choices.length, 2);
  await write({ moments: [{ id: far!, choose: true }] });
  assert.deepEqual(await figures(id!), [[null, "distance", 2, "planned"]]);
  assert.equal((await store.plannedById([id!]))[0]!.chosen, 1);
  await write({ moments: [{ id: rest!, choose: true }] });
  assert.deepEqual([(await row(id!))!.status, (await row(id!))!.why], ["cancelled", "elle fait mal"]);
  await write({ moments: [{ id: far!, choose: true }] });
  assert.deepEqual([(await row(id!))!.status, (await row(id!))!.why], ["planned", ""]);
});

test("A few words on food or on sport are facts, a text on them is read where it belongs", async () => {
  const { write, store } = await started();
  await write({ notes: [
    { topic: "nutrition", title: "Petit-déjeuner", text: "café seul" }, { topic: "sport", title: "Escalade", text: "depuis 2015" },
    { topic: "nutrition", title: "Ce qu'on fait", text: "Des protéines à chaque repas.", recall: "always" }, { topic: "portrait", title: "Toi", text: "Matinal." },
  ] });
  assert.deepEqual((await store.traits()).map((x) => [x.name, x.value]), [["Petit-déjeuner", "café seul"], ["Escalade", "depuis 2015"]]);
  assert.deepEqual((await store.documents()).map((x) => [x.kind, x.title]), [["nutrition", "Ce qu'on fait"], ["portrait", "Toi"]]);
  await write({ notes: [{ title: "Petit-déjeuner", text: "café et tartines" }] });
  assert.deepEqual((await store.traits()).map((x) => x.value), ["café et tartines", "depuis 2015"], "its title alone finds it");
});

test("An activity nobody named goes by a name everywhere, and its figures stay with sport", async () => {
  const { write, store } = await started();
  const free = (id: string, day: string) => ({ id, kind: "other", name: "Séance libre", day, time: "18:00", text: "", values: [{ key: "duration" as const, unit: "min", daily: "sum" as const, value: 40 }, { key: "activity_heart_rate" as const, unit: "bpm", daily: "mean" as const, value: 130 }] });
  await saveActivities(store, "garmin", [free("1", "2027-01-04"), free("2", "2027-01-05")], true);
  await write({ moments: [{ activity: "autre", title: "Yoga", text: "Au parc.", figures: { durée: 30 } }] });
  assert.deepEqual((await store.activityTypes()).map((x) => x.type), ["autre"]);
  const { entries, types } = await store.journal({ limit: 10 });
  assert.deepEqual([entries.map((e) => e.type), types], [["autre", "autre", "autre"], [{ type: "autre", count: 3 }]]);
  assert.equal((await trends(store, "28")).find((x) => x.unit === "bpm")!.field, "sport");
  assert.deepEqual(await store.typesToLearn(), []);
});

test("A fact that lasts, and a goal told by a figure", async () => {
  const { write, store } = await started();
  await write({
    notes: [{ topic: "santé", title: "Allergie", text: "arachides", tags: { food: ["arachides"] } }],
    goals: [{ title: "Silhouette plus sèche", text: "Me sentir léger.", told_by: [{ measure: "tour de taille", value: 80 }] }],
  });
  assert.deepEqual((await store.traits()).map(({ topic, name, value, about }) => ({ topic, name, value, about })), [{ topic: "santé", name: "Allergie", value: "arachides", about: "nutrition" }]);
  const { goals } = await store.person();
  assert.deepEqual([goals[0]!.title, goals[0]!.text, goals[0]!.measures.length], ["Silhouette plus sèche", "Me sentir léger.", 1]);
  assert.equal((await store.targets())[0]!.value, 80);
  // Said again in other words, the goal is another one: the line to cross stays, and it takes it.
  const said = await write({ goals: [{ title: "Plus sec", told_by: [{ measure: "tour de taille" }] }] });
  assert.deepEqual([said.goals_removed, (await store.targets())[0]!.value, (await store.person()).goals.map((g) => g.title)], [["Silhouette plus sèche"], 80, ["Plus sec"]]);
});

test("A session said without its number takes the free place of the day, then of the week, then makes one", async () => {
  const { write } = await started();
  const { moments: [monday, wednesday] } = await write({ moments: [{ routine: "Footing", day: "2027-01-10", status: "planned" }, { routine: "Footing", day: "2027-01-06", status: "planned" }] });
  const done = async () => (await write({ moments: [{ routine: "footing", figures: { distance: 7 }, text: String(Math.random()) }] })).moments[0];
  assert.equal(await done(), wednesday);
  assert.equal(await done(), monday);
  assert.ok(![monday, wednesday].includes((await done())!));
});

test("A name close to another is made, and said. A measure nobody knows is refused", async () => {
  const { write, store } = await started();
  const said = await write({ moments: [{ activity: "musculation", of: { "développé couché haltères": { sets: 3, reps: 10, load: 24 } } }, { activity: "Musculations", figures: { durée: 30 } }] });
  assert.deepEqual(said.close_names, [{ created: "développé couché haltères", kind: "exercise", close: ["développé couché"] }]);
  assert.equal((await store.labels()).ofKind("activity").filter((l) => l.name.startsWith("musculation")).length, 1);
  await assert.rejects(write({ moments: [{ activity: "escalade", figures: { "blocs flashés": 3 } }] }), /Unknown measure: "blocs flashés"\. Close measures: blocs réussis/);
  await write({ labels: [{ kind: "measure", name: "blocs flashés", unit: "", daily: "sum" }], moments: [{ activity: "escalade", figures: { "blocs flashés": 3 } }] });
});

test("A grade and the one with a plus are two measures", async () => {
  const { write, store, figures } = await started();
  const grade = (name: string) => ({ kind: "measure" as const, name, unit: "", daily: "sum" as const });
  await write({ labels: [grade("6B réussis")] });
  const { moments: [id] } = await write({ labels: [grade("6B+ réussis")], moments: [{ activity: "escalade", figures: { "6B+ réussis": 1 } }] });
  assert.deepEqual(await figures(id!), [[null, "6B+ réussis", 1]]);
  assert.deepEqual((await store.labels()).ofKind("measure").map((l) => l.name).filter((n) => n.startsWith("6B")), ["6B réussis", "6B+ réussis"]);
});

test("What is no figure in `of` is refused in words that say what to write", async () => {
  const { write } = await started();
  const swum = (detail: Record<string, unknown>) => write({ moments: [{ activity: "natation", of: { crawl: detail } }] } as SaveInput);
  await assert.rejects(swum({ sets: 10, reps: 100, unit: "m" }), /`reps` are repetitions, without a `unit`/);
  await assert.rejects(swum({ sets: 10, allure: "2:05" }), /Not a figure: allure\. What is no figure goes in `text`/);
});

test("Two moments that are the same thing make one, what was told wins, and undoing puts both back", async () => {
  const { write, figures, row } = await started();
  const { moments: [told, other] } = await write({ moments: [{ activity: "course à pied", figures: { distance: 10 }, text: "Facile." }, { activity: "course à pied", figures: { distance: 10.2, durée: 55 }, text: "Le long du canal." }] });
  const { save: id } = await write({ moments: [{ id: told!, absorb: [other!] }] });
  assert.deepEqual(await figures(told!), [[null, "distance", 10], [null, "durée", 55]]);
  assert.equal((await row(told!))!.text, "Facile.\nLe long du canal.");
  assert.equal(await row(other!), undefined);
  await write({ undo: id });
  assert.deepEqual([await figures(told!), await figures(other!)], [[[null, "distance", 10]], [[null, "distance", 10.2], [null, "durée", 55]]]);
});

test("The review of the morning is a write apart: putting it back undoes nothing else", async () => {
  const { write, row, store } = await started();
  const { moments: [id] } = await write({ moments: [{ routine: "Haut du corps", day: "2027-01-07", status: "planned" }] });
  const said = await write({ notes: [{ topic: "matin", text: "On garde plus léger." }, { topic: "idée", text: "Une séance de jambes en moins." }], moments: [{ id: id!, day: "2027-01-08", why: "Tes jambes." }, { activity: "marche", figures: { durée: 20 } }] });
  assert.deepEqual([said.moments[0], (await row(id!))!.start_day], [id, "2027-01-08"]);
  await assert.rejects(write({ notes: [{ topic: "matin", text: "Encore." }] }), /The review of today is already done/);
  await write({ undo: said.morning as number });
  assert.equal((await row(id!))!.start_day, "2027-01-07");
  assert.ok(await row(said.moments[1]!));
  assert.equal((await store.notesOn("morning"))[0]!.text, "On garde plus léger.");
  await assert.rejects(write({ notes: [{ topic: "matin", text: "x" }], routines: [{ title: "Footing", days: [7], why: "x" }] }), /already done|never the program/);
});

test("What is forgotten leaves nothing behind, and the notes of the same words are to write again", async () => {
  const { write, store, row, say } = await started();
  const message = await say("Ma sœur se marie, j'ai trop bu.");
  const { moments: [id], notes: [note] } = await write({ messages: [message], moments: [{ activity: "soirée", text: "Trop bu.", figures: { durée: 200 } }], notes: [{ topic: "vie", title: "Sœur", text: "se marie" }] });
  const gone = await forget(store, { moments: [id!] });
  assert.deepEqual(gone.notes_to_rewrite.map((n) => n.id), [note]);
  assert.equal(await row(id!), undefined);
  assert.deepEqual([await store.db.all("SELECT 1 FROM message"), await store.db.all("SELECT 1 FROM change WHERE kind = 'moment' AND ref = ?", id!)], [[], []]);
  await write({ notes: [{ id: note!, text: "se marie en juin", purge_history: true }] });
  assert.ok(!JSON.stringify(await store.db.all("SELECT was FROM change WHERE kind = 'note' AND ref = ?", note!)).includes("se marie\""));
});

test("A figure that hurts goes away for good, with its targets", async () => {
  const { write, store } = await started();
  await write({ moments: [{ log: "pesée", figures: { poids: 82 } }], targets: [{ measure: "poids", value: 78 }] });
  await forget(store, { labels: [{ kind: "measure", name: "poids" }] });
  assert.deepEqual([(await store.measures()).some((m) => m.name === "poids"), await store.targets()], [false, []]);
  assert.ok(await store.db.get("SELECT 1 FROM seen WHERE uid = 'measure-weight'"));
});

test("Two facts of the same title under two topics are two notes, and it is said", async () => {
  const { write, store } = await started();
  const home = { title: "à la maison" };
  const said = await write({ notes: [{ ...home, topic: "vie", text: "Vit avec Tom" }, { ...home, topic: "matériel", text: "Barre de traction" }] });
  const [life, gear] = said.notes;
  assert.deepEqual(said.same_title, [{ note: gear, topic: "matériel", also: { note: life, topic: "vie" } }]);
  await write({ notes: [{ ...home, topic: "Vie", text: "Vit seule" }] });
  assert.deepEqual((await store.notes()).filter((n) => n.title === home.title).map((n) => [n.id, n.text]), [[life, "Vit seule"], [gear, "Barre de traction"]]);
});

test("A bad day with its night can be shown", async () => {
  const { write, store } = await started();
  const { moments: [id] } = await write({ moments: [{ event: "ressenti", title: "Jour sans", effect: "adapt", figures: { sommeil: 5 } }] });
  assert.deepEqual((await show(store, "moment", id!) as { figures: unknown }).figures, { sommeil: 5 });
});

test("What the person wrote themselves only changes for who has read it", async () => {
  const { write, store } = await started();
  const { notes: [id] } = await write({ notes: [{ topic: "constraints", title: "Règles", text: "Pas le dimanche." }] });
  await save(store, { notes: [{ id: id!, text: "Pas le samedi." }] }, "person");
  await assert.rejects(write({ notes: [{ id: id!, text: "Jamais le lundi." }] }), /themselves.*Pas le samedi\./s);
  const { version } = (await store.document(id!));
  await write({ notes: [{ id: id!, replace: [{ old: "samedi", new: "samedi matin" }], read: version }] });
  assert.equal((await store.document(id!)).body, "Pas le samedi matin.");
});

test("The same write sent again counts once, and the old way of writing is refused", async () => {
  const { write, store } = await started();
  const input: SaveInput = { moments: [{ activity: "course à pied", figures: { distance: 5 } }] };
  const first = await write(input);
  const again = await write(input);
  assert.deepEqual([again.moments, again.already_saved], [first.moments, true]);
  assert.equal((await store.entries("2027-01-06", "2027-01-06")).length, 1);
  await assert.rejects(write({ entries: [] } as never), /Your tools changed: "save" no longer takes entries/);
  // Ticked, unticked, ticked again: each one counts.
  const { moments: [id] } = await write({ moments: [{ routine: "Footing", day: "2027-01-06", status: "planned" }] });
  for (const status of ["done", "planned", "done"] as const) await write({ moments: [{ id: id!, status }] });
  assert.equal((await store.db.get<{ status: string }>("SELECT status FROM moment WHERE id = ?", id!))!.status, "done");
});

test("What the tools show can be sent back: nothing changes", async () => {
  const { write, store } = await started();
  const { moments } = await write({
    labels: [{ kind: "dish", name: "curry", figures: { calories: [500, 700] } }],
    goals: [{ title: "Sec", told_by: [{ measure: "tour de taille", value: 82 }, { measure: "masse grasse", better: "down" }] }, { title: "Fort", told_by: [{ measure: "charge max par exercice" }] }],
    notes: [{ topic: "corps", title: "main", text: "gaucher" }, { topic: "constraints", title: "Règles", text: "Pas le dimanche.", back_on: "2027-02-01" }],
    moments: [
      { routine: "Haut du corps", as_planned: true, text: "Bien." },
      { activity: "escalade", title: "Bloc", of: { "traction lestée": [{ load: 10, reps: 5 }, { load: 15, reps: 3 }], gainage: { sets: 3, reps: 10 } }, tags: { effort: ["easy"], chaussures: ["bleues"] } },
      { meal: "dîner", time: "20:15", of: { curry: { portions: 1.5 }, yaourt: { calories: [80, 120] } } },
      { event: "blessure", title: "Épaule", end: null, effect: "adapt", back_on: "2027-01-11", ask: "Ça va ?", of: { "épaule droite": { douleur: 6 } } },
      { log: "mensurations", figures: { "tour de taille": 84 } },
    ],
  });
  const ahead = (await store.planned("2027-01-07", "2027-01-17")).map((p) => p.id);
  assert.ok(ahead.length);
  const tables = ["moment", "value", "step", "tag", "note", "goal", "target", "label", "label_in", "routine"];
  const all = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await store.db.all<{ row: string }>(`SELECT (to_jsonb(t) - 'id')::text AS row FROM ${t} t`)).map((x) => x.row).toSorted()])));
  const before = await all();
  for (const id of [...moments, ...ahead]) {
    const { said: _said, over_time: _levels, state: _state, estimated: _estimated, compared: _compared, ...shown } = await show(store, "moment", id);
    await write({ moments: [shown as { id: number }] });
  }
  const { routines } = (await list(store, "routines")) as { routines: object[] };
  await write({ notes: await list(store, "notes"), routines, ...(await list(store, "goals") as object) } as SaveInput);
  for (const { id } of (await store.labels()).all) {
    const { id: _id, ...label } = await show(store, "label", id);
    await write({ labels: [label] } as unknown as SaveInput);
  }
  assert.deepEqual(await all(), before);
});

test("Figures of a session still ahead are what to expect of it, and what they did of it is done today", async () => {
  const { write, figures, store } = await started();
  const [haut, footing] = await store.planned("2027-01-06", "2027-01-10");
  await write({ moments: [{ id: footing!.id, figures: { distance: 5 }, why: "Peu de temps" }] });
  assert.deepEqual([await figures(footing!.id), (await store.plannedById([footing!.id]))[0]!.state], [[[null, "distance", 5, "planned"]], "planned"]);
  await write({ moments: [{ id: footing!.id, day: "2027-01-09", figures: { distance: 6 } }, { routine: "Haut du corps", text: "Dur mais bien." }] });
  assert.deepEqual((await store.plannedById([footing!.id, haut!.id])).map((p) => [p.title, p.start, p.state]).toSorted(), [["Footing", "2027-01-09", "planned"], ["Haut du corps", "2027-01-06", "done"]]);
  await write({ moments: [{ id: footing!.id, status: "done" }] });
  assert.deepEqual(await distances(store), [["2027-01-06", 6]], "ahead of its day, it took place today");
});

test("The way it went comes with what they told of it, and a way can change one exercise of the program", async () => {
  const { write, figures, store, row } = await started();
  const [haut] = await store.planned("2027-01-06", "2027-01-06");
  const said = await write({
    moments: [{ id: haut!.id, choices: [{ if: "en forme", routine: "Haut du corps", steps: { "développé couché": { load: 70 } } }, { if: "mal à l'épaule", activity: "repos" }] }],
    notes: [{ topic: "morning", text: "On verra ce soir." }],
  });
  const [strong] = said.choices[haut!.id]!;
  await write({ moments: [{ id: strong!, choose: true, status: "done", text: "Super.", figures: { durée: 50 } }] });
  assert.deepEqual([(await row(haut!.id))!.status, (await row(haut!.id))!.text, await figures(haut!.id)], ["done", "Super.", [[null, "durée", 50]]]);
  assert.equal((await store.plannedById([haut!.id]))[0]!.exercises[0]!.load, 70);
  await assert.rejects(write({ moments: [{ activity: "yoga", day: "2027-01-08", choices: [{ if: "a", activity: "yoga", steps: { chien: { sets: 2 } } }, { if: "b", activity: "repos" }] }] }), /follows no session of the program/);
});

test("A measure keeps its place in the ways to show an activity when it changes its name", async () => {
  const { write, store } = await started();
  await write({ labels: [{ kind: "activity", name: "escalade", card: { layout: { card: ["blocs réussis"], blocks: [{ type: "figures", measures: ["blocs réussis"] }] } } }] });
  await write({ labels: [{ kind: "measure", name: "blocs réussis", rename: "blocs" }] });
  assert.deepEqual((await store.labels()).find("activity", "escalade")!.card.layout, { card: ["blocs"], blocks: [{ type: "figures", measures: ["blocs"] }] });
});

test("What is forgotten leaves the past too, and what became something else follows it", async () => {
  const { write, figures, store, everything } = await started();
  const { moments: [kept] } = await write({ moments: [{ activity: "escalade", text: "Belle séance." }] });
  const { moments: [twice] } = await write({ moments: [{ activity: "escalade", title: "Bis", text: "SECRET" }] });
  await write({ moments: [{ id: kept!, absorb: [twice!] }] });
  const photo = await store.addPhoto(JPEG, undefined, "LEGENDE");
  await write({ photos: [{ id: photo.id, caption: "autre", moment: kept! }] });
  await forget(store, { moments: [kept!] });
  const { moments: [tape] } = await write({ moments: [{ log: "mensurations", figures: { poids: 87.654 } }] });
  await write({ moments: [{ id: tape!, text: "Le matin." }] });
  await forget(store, { labels: [{ kind: "measure", name: "poids" }] });
  for (const word of ["SECRET", "LEGENDE", "87.654"]) assert.ok(!(await everything()).includes(word), word);

  const { moments: [run] } = await write({ moments: [{ activity: "course à pied", figures: { distance: 8.125 } }] });
  const later = await write({ moments: [{ id: run!, text: "Sous la pluie." }] });
  await forget(store, { labels: [{ kind: "measure", name: "distance", of: "course à pied" }] });
  await write({ undo: later.save });
  assert.deepEqual(await figures(run!), [], "undoing something else does not bring it back");

  const { moments: [lift] } = await write({ moments: [{ activity: "musculation", of: { "rowing barre": { load: 80 } } }] });
  const said = await write({ moments: [{ id: lift!, text: "Lourd." }] });
  await write({ labels: [{ kind: "exercise", name: "tirage buste penché" }] });
  await write({ labels: [{ kind: "exercise", name: "tirage buste penché", merge: ["rowing barre"] }] });
  await write({ undo: said.save });
  assert.deepEqual(await figures(lift!), [["tirage buste penché", "charge max par exercice", 80]]);
});

test("Undoing is refused in words when something took the place since", async () => {
  const { write, store } = await started();
  const { notes: [hand] } = await write({ notes: [{ topic: "corps", title: "main", text: "gaucher" }] });
  const ended = await write({ notes: [{ id: hand!, ended: true }] });
  await write({ notes: [{ topic: "corps", title: "main", text: "droitier" }] });
  await assert.rejects(write({ undo: ended.save }), /cannot be undone: something took its place since/);
  const { moments: [head] } = await write({ moments: [{ activity: "natation", title: "Selon", day: "2027-01-08", choices: [{ if: "ok", activity: "natation", title: "2 km" }, { if: "mal", activity: "repos" }] }] });
  const gone = await write({ moments: [{ id: head!, remove: true }] });
  await write({ undo: gone.save });
  assert.equal((await store.plannedById([head!]))[0]!.choices.length, 2, "a day comes back with the ways it can go");
});

/** A run as a watch gives it. */
const run = (id: string, day: string, value: number): Activity => ({ id, kind: "running", name: "Run", day, time: "18:00", text: "", values: [{ key: "distance", unit: "km", daily: "sum", subject: "running", value }] });
const distances = async (store: Store) => (await stats(store, { measure: "distance", by: "day", from: "2027-01-01", to: "2027-01-31" })).buckets.map((b) => [b.start, b.value]);

test("A session done on another day, or already filled by a watch, counts once", async () => {
  const { write, store, on } = await started();
  const [footing] = await store.planned("2027-01-09", "2027-01-09");
  on("2027-01-08");
  await write({ moments: [{ id: footing!.id, day: "2027-01-08", figures: { distance: 8 } }] });
  const { week } = await page(store);
  assert.deepEqual(week.filter((d) => [...d.planned, ...d.entries].some((x) => x.id === footing!.id)).map((d) => d.day), ["2027-01-08"], "on the day it took place, and only there");
  await saveActivities(store, "garmin", [run("1", "2027-01-08", 8)], true);
  assert.deepEqual(await distances(store), [["2027-01-08", 8]]);
  on("2027-01-16");
  await saveActivities(store, "garmin", [run("2", "2027-01-16", 9)], true);
  const said = await write({ moments: [{ routine: "Footing", figures: { distance: 9 }, text: "Bonne sortie." }] });
  assert.equal(said.took_the_place_of, undefined);
  assert.deepEqual(await distances(store), [["2027-01-08", 8], ["2027-01-16", 9]]);
});

test("What they said wins over what a watch saw, whichever moment is kept", async () => {
  const { write, figures, store } = await started();
  const { moments: [told] } = await write({ moments: [{ activity: "musculation", title: "Jambes", day: "2027-01-05", of: { squat: { sets: 5, reps: 5, load: 100 } } }] });
  await saveActivities(store, "garmin", [{ id: "1", kind: "strength_training", name: "Muscu", day: "2027-01-04", time: "18:00", text: "", values: [{ key: "exercise_sets", unit: "", daily: "sum", subject: "squat", value: 4 }, { key: "exercise_load", unit: "kg", daily: "max", subject: "squat", value: 60 }, { key: "duration", unit: "min", daily: "sum", value: 52 }] }], true);
  const [watch] = await store.entries("2027-01-04", "2027-01-04");
  await write({ moments: [{ id: watch!.id, absorb: [told!] }] });
  assert.deepEqual((await figures(watch!.id)).toSorted(), [[null, "durée", 52, "measured"], ["squat", "charge max par exercice", 100], ["squat", "répétitions par exercice", 25], ["squat", "séries par exercice", 5]]);
});
