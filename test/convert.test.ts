import assert from "node:assert/strict";
import { test } from "node:test";
import { LANGUAGES } from "../src/languages/index.ts";
import { check } from "../src/server/before/check.ts";
import { minutesOf } from "../src/server/before/program.ts";
import { read } from "../src/server/before/read.ts";
import { TODAY, converted, copyOf } from "./before.ts";

const ALL_OUT = LANGUAGES.fr.watch.measures.all_out;
const RUN = { id: 1, name: "distance", subject: "course à pied", unit: "km" };
const TIME = { id: 2, name: "durée", unit: "min" };

test("a planned session and what was told of it are one moment", () => {
  const c = converted(copyOf({
    measure: [RUN, TIME],
    planned: [{ title: "Footing", type: "course à pied", start_day: "2027-01-04", end_day: "2027-01-04", why: "Genou fragile", time: "18:00" }],
    entry: [{ type: "course à pied", title: "Footing au parc", day: "2027-01-04", text: "Facile.", planned_id: 1 }],
    measure_value: [{ measure_id: 2, planned_id: 1, value: 40 }, { measure_id: 1, entry_id: 1, value: 7 }],
  }));
  const m = c.one("moment");
  assert.deepEqual([m.title, m.planned, m.status, m.text, m.why, m.time, m.start_day, m.done_on], ["Footing", true, "done", "Footing au parc\nFacile.", "Genou fragile", "18:00", "2027-01-04", null]);
  assert.deepEqual(c.figures({ trust: "planned" }), ["durée = 40"]);
  assert.deepEqual(c.figures({ trust: "told" }), ["distance = 7"]);
  assert.equal(c.label("activity", "course à pied").code, "running");
  assert.deepEqual(c.wrong, []);
});

test("two answers to one planned session are two moments, and nothing counts twice", () => {
  const c = converted(copyOf({
    measure: [TIME],
    planned: [{ title: "Vélo", type: "vélo", start_day: "2027-01-02", end_day: "2027-01-03" }],
    entry: [{ type: "vélo", title: "Aller", day: "2027-01-02", planned_id: 1 }, { type: "vélo", title: "Retour", day: "2027-01-03", planned_id: 1 }],
    measure_value: [{ measure_id: 2, planned_id: 1, value: 90 }, { measure_id: 2, entry_id: 2, value: 50 }],
  }));
  assert.deepEqual(c.all("moment").map((m) => [m.title, m.planned === true, m.end_day, m.done_on, m.status]), [["Vélo", true, "2027-01-03", "2027-01-02", "done"], ["Retour", false, "2027-01-03", null, "done"]]);
  assert.deepEqual(c.figures(), ["durée = 50"]);
  assert.deepEqual(c.wrong, []);
});

test("a session not done keeps what was said of it, unless figures say it took place after all", () => {
  const planned = [{ title: "Natation", type: "natation", start_day: "2027-01-04", end_day: "2027-01-04", said: "not_done" }];
  const missed = converted(copyOf({ measure: [TIME], planned, entry: [{ type: "note", title: "Trop fatigué", day: "2027-01-04", planned_id: 1, text: "Une autre fois." }] }));
  assert.deepEqual([missed.one("moment").title, missed.one("moment").status, missed.one("moment").text], ["Natation", "missed", "Trop fatigué\nUne autre fois."]);
  const swum = converted(copyOf({ measure: [TIME], planned, entry: [{ type: "natation", title: "Au lac", day: "2027-01-04", planned_id: 1 }], measure_value: [{ measure_id: 2, entry_id: 1, value: 20 }] }));
  assert.deepEqual(swum.all("moment").map((m) => m.status), ["done", "missed"]);
});

test("what was corrected is a change of its moment", () => {
  const c = converted(copyOf({
    measure: [RUN],
    entry: [
      { type: "course à pied", title: "Sortie", day: "2027-01-04", replaced_by: 2 },
      { type: "course à pied", title: "Sortie longue", day: "2027-01-04", created_at: "2027-01-05T09:00:00.000Z" },
    ],
    measure_value: [{ measure_id: 1, entry_id: 1, value: 10 }, { measure_id: 1, entry_id: 2, value: 12 }],
  }));
  const m = c.one("moment");
  const change = c.one("change", { kind: "moment", ref: m.id });
  const was = change.was as { row: { title: string }; value: { value: number }[] };
  assert.deepEqual([m.title, was.row.title, was.value[0]!.value], ["Sortie longue", "Sortie", 10]);
  assert.equal(c.one("save", { id: change.save }).at, "2027-01-05T09:00:00.000Z");
  assert.deepEqual(c.figures(), ["distance = 12"]);
});

test("the sport of a figure says nothing more on a session of that sport", () => {
  const c = converted(copyOf({
    measure: [RUN, { id: 2, name: "distance", subject: "vélo", unit: "km" }],
    entry: [{ type: "course à pied", title: "Duathlon", day: "2027-01-03" }],
    measure_value: [{ measure_id: 1, entry_id: 1, value: 5 }, { measure_id: 2, entry_id: 1, value: 20 }],
  }));
  assert.deepEqual(c.figures(), ["distance = 5", "distance / vélo = 20"]);
  assert.deepEqual([c.label("measure", "distance").code, c.label("measure", "distance").card.apart], ["distance", true]);
});

test("the sets of a whole session are those of its sport, not of an exercise", () => {
  const c = converted(copyOf({
    measure: [TIME, { id: 3, name: "séries", subject: "musculation", unit: "" }, { id: 5, name: "répétitions", subject: "squat", unit: "" }, { id: 4, name: "charge", subject: "squat", unit: "kg", daily: "max" }],
    entry: [{ type: "musculation", title: "Jambes", day: "2027-01-03" }],
    measure_value: [{ measure_id: 2, entry_id: 1, value: 50 }, { measure_id: 3, entry_id: 1, value: 12 }, { measure_id: 5, entry_id: 1, value: 30 }, { measure_id: 4, entry_id: 1, value: 80 }],
  }));
  assert.deepEqual(c.figures(), ["durée = 50", "séries = 12", "répétitions / squat = 30", "charge / squat = 80"]);
  assert.deepEqual(c.all("label", { kind: "exercise" }).map((l) => l.name), ["squat"]);
});

test("a muscle and a painful place of the same name are two labels, and sets come from the exercises", () => {
  const sets = { name: "séries par exercice", unit: "", part: "dos" };
  const c = converted(copyOf({
    measure: [TIME, { ...sets, id: 3, subject: "tractions" }, { ...sets, id: 4, subject: "rowing" }, { id: 5, name: "séries par muscle", subject: "dos" }, { id: 6, name: "séries par muscle", subject: "jambes" }],
    entry: [{ type: "musculation", title: "Dos", day: "2027-01-04" }],
    measure_value: [2, 3, 4, 5, 6].map((id, i) => ({ measure_id: id, entry_id: 1, value: [60, 4, 3, 8, 2][i]! })),
    event: [{ title: "Mal de dos", type: "blessure", start_day: "2027-01-05", pain: { place: "dos", side: null, levels: [{ day: "2027-01-05", level: 4 }, { day: "2027-01-06", level: 2 }] } }],
  }));
  assert.equal(c.all("label", { name: "dos" }).map((l) => l.kind).sort().join(), "muscle,place");
  assert.deepEqual(c.figures({ trust: "told", day: null }), ["durée = 60", "séries par exercice / tractions = 4", "séries par exercice / rowing = 3", "séries par exercice / dos = 1", "séries par exercice / jambes = 2"]);
  assert.deepEqual(c.all("label_in", { parent: c.label("muscle", "dos").id }).map((x) => x.label), [c.label("exercise", "tractions").id, c.label("exercise", "rowing").id]);
  assert.deepEqual(c.all("value", { of: c.label("place", "dos").id }).map((v) => [v.day, v.value]), [["2027-01-05", 4], ["2027-01-06", 2]]);
  assert.ok(c.label("measure", "séries par exercice").aliases.includes("séries par muscle"));
  assert.deepEqual(c.wrong, []);
});

test("a dish, an exercise on two machines and a layout become the card of their label", () => {
  const load = (id: number, subject: string) => ({ id, name: "charge", subject, unit: "kg", daily: "max" });
  const c = converted(copyOf({
    measure: [load(3, "leg press"), { id: 4, name: "protéines", unit: "g", domain: "nutrition" }, TIME],
    exercise: [{ name: "leg press", data: { also: ["presse"], gear: "presse inclinée", muscles: ["cuisses", "fessiers"], note: "Siège 3" } }],
    dish: [{ name: "curry", data: { also: ["curry de pois chiches"], portion: "une assiette", measures: [{ name: "protéines", value: 25, low: 20, high: 30 }] } }],
    layout: [{ type: "musculation", spec: { card: ["durée"], blocks: [] } }],
    entry: [
      { type: "musculation", title: "Jambes", day: "2027-01-03", data: { gear: { presse: "presse horizontale" } } },
      { type: "repas", title: "Dîner", day: "2027-01-03", data: { dishes: [{ name: "curry de pois chiches", portions: 1.5 }] }, estimated: true },
    ],
    measure_value: [{ measure_id: 3, entry_id: 1, value: 120 }, { measure_id: 2, entry_id: 1, value: 45 }, { measure_id: 4, entry_id: 2, value: 37.5, low: 30, high: 45 }],
  }));
  assert.deepEqual(c.label("exercise", "leg press").card, { gear: "presse inclinée", note: "Siège 3" });
  assert.deepEqual(c.label("exercise", "leg press").aliases, ["presse"]);
  assert.ok(c.figures().includes("charge / leg press (presse horizontale) = 120"));
  const other = c.label("exercise", "leg press (presse horizontale)");
  assert.deepEqual(c.all("label_in", { label: other.id }).map((x) => [x.parent, x.main]), [[c.label("exercise", "leg press").id, false], [c.label("muscle", "cuisses").id, true]]);
  assert.deepEqual(c.report.other_gear, ["leg press (presse horizontale)"]);
  assert.deepEqual(c.label("activity", "musculation").card, { layout: { card: ["durée"], blocks: [] } });
  const curry = c.label("dish", "curry");
  assert.deepEqual([curry.card, curry.aliases], [{ portion: "une assiette" }, ["curry de pois chiches"]]);
  assert.deepEqual(c.figures({ of: curry.id, moment: null }), ["protéines / curry = 25 [20, 30]"]);
  assert.deepEqual(c.figures({ moment: 2 }), ["protéines = 37.5 [30, 45]", "portions / curry = 1.5"]);
  assert.deepEqual([c.label("meal", "repas").area, c.label("measure", "protéines").area, c.label("measure", "protéines").code], ["food", "food", "protein"]);
  assert.deepEqual(c.wrong, []);
});

test("goals, targets and the words of a goal are together", () => {
  const c = converted(copyOf({
    person: { height: 172, goals: [{ title: "Plus sèche", measures: [{ id: 3, better: null }, { id: 4, better: "down" }], strength: false }, { title: "Garder de la force", measures: [], strength: true }] },
    measure: [{ id: 3, name: "poids", unit: "kg", daily: "mean" }, { id: 4, name: "tour de taille", unit: "cm", daily: "mean" }, { id: 5, name: "calories", unit: "kcal", domain: "nutrition" }],
    target: [{ measure_id: 3, value: 62, by_day: "2027-06-01", start_day: "2026-12-01" }, { measure_id: 5, value: 1900, max: 2200, per: "day" }],
    document: [{ kind: "goal", title: "Mes objectifs" }],
    document_version: [{ document_id: 1, body: "Avant" }, { document_id: 1, body: "Être plus sèche pour grimper.", at: "2027-01-02T08:00:00.000Z", author: "person" }],
  }));
  assert.deepEqual(c.all("goal").map((g) => [g.rank, g.title, g.text]), [[0, "Plus sèche", "Être plus sèche pour grimper."], [1, "Garder de la force", ""]]);
  const named = c.all("target").map((t) => [t.goal, c.rows.label.find((l) => l.id === t.measure)!.name, t.low, t.high, t.better, t.per, t.by_day]);
  assert.deepEqual(named, [
    [1, "poids", 62, 62, null, null, "2027-06-01"],
    [1, "tour de taille", null, null, "down", null, null],
    [2, "charge max par exercice", null, null, "up", null, null],
    [null, "calories", 1900, 2200, null, "day", null],
  ]);
  assert.deepEqual(c.all("change", { kind: "goal" }).map((x) => (x.was as { row: { text: string } }).row.text), ["", "Avant"]);
  assert.equal(c.rows.note.length, 0);
  assert.deepEqual(c.figures({ measure: c.label("measure", "taille debout").id }), ["taille debout = 172"]);
});

test("goals only in words keep the targets they came with", () => {
  const c = converted(copyOf({
    measure: [{ id: 1, name: "poids", unit: "kg", daily: "mean" }, { id: 2, name: "calories", unit: "kcal" }],
    target: [{ measure_id: 1, value: 60 }, { measure_id: 2, value: 1800, per: "day" }],
    document: [{ kind: "goal", title: "Grimper léger" }], document_version: [{ document_id: 1, body: "Me sentir légère." }],
  }));
  assert.deepEqual([c.one("goal").title, c.one("goal").text, c.all("target").map((t) => t.goal)], ["Grimper léger", "Me sentir légère.", [1, null]]);
});

test("how long a session lasts, in words, is what it is planned to last", () => {
  assert.deepEqual(["45 min", "1 h", "1h15", "1 h 15 min", "45 à 60 min", "1-2 h", "1h30-2h", "environ 40 min", "30 minutes", "1,5 h"].map((w) => minutesOf(w)), [[45, 45], [60, 60], [75, 75], [75, 75], [45, 60], [60, 120], [90, 120], [40, 40], [30, 30], [90, 90]]);
  assert.deepEqual(["selon la forme", "45", "3 x 20 min", "10 km"].map((w) => minutesOf(w)), [null, null, null, null]);
  const c = converted(copyOf({
    planned: [
      { title: "Renfo", type: "renforcement", start_day: TODAY, end_day: TODAY, duration: "20 à 30 min", content: "Gainage" },
      { title: "Renfo", type: "renforcement", start_day: "2027-01-04", end_day: "2027-01-04", duration: "20 min", content: "Gainage" },
      { title: "Marche", type: "marche", start_day: "2027-01-07", end_day: "2027-01-07", duration: "selon la forme" },
      { title: "Sortie", type: "course à pied", start_day: "2027-01-08", end_day: "2027-01-08", duration: "8 à 10 km" },
    ],
  }));
  assert.deepEqual(c.figures(), ["durée = 25 [20, 30]", "distance = 9 [8, 10]"]);
  assert.deepEqual(c.all("moment").map((m) => m.how), ["Gainage", "20 min\n\nGainage", "selon la forme", null]);
});

test("what life brought: when it ends, what it changes, how they feel, and which notes it belongs to", () => {
  const c = converted(copyOf({
    event: [
      { title: "Vacances", type: "voyage", start_day: "2027-02-01", end_day: "2027-02-08", effect: "lighter", note: "Sans salle.", ask_on: "2027-02-09", ask: "Alors ?", about: "both" },
      { title: "Fatigue", start_day: TODAY, end_day: TODAY, effect: "adapt", feeling: "low" },
      { title: "Épaule", type: "blessure", start_day: TODAY, effect: "none", pain: { place: "épaule", side: "right", levels: [] } },
    ],
    reminder: [{ day: "2027-01-05", event_id: 3, ask_on: "2027-01-05" }],
  }));
  assert.deepEqual(c.all("moment").map((m) => [m.title, m.end_day, m.effect, m.back_on, m.ask]), [["Vacances", "2027-02-08", "lighter", "2027-02-09", "Alors ?"], ["Fatigue", TODAY, "adapt", null, ""], ["Épaule", null, null, null, ""]]);
  const tags = (moment: number) => c.all("tag", { moment }).map((t) => c.rows.label.find((l) => l.id === t.label)!).map((l) => [l.kind, l.name, l.code, l.area]);
  assert.deepEqual(tags(1), [["topic", "sport", "sport", "sport"], ["topic", "alimentation", "nutrition", "food"]]);
  assert.deepEqual(tags(2), [["feeling", "peu d'énergie", "low", null]]);
  assert.deepEqual(tags(3), [["place", "épaule à droite", null, "body"]]);
  assert.deepEqual(c.one("label_in"), { label: c.label("place", "épaule à droite").id, parent: c.label("place", "épaule").id, main: true });
  assert.equal(c.one("reminder").moment, 3);
});

test("a fact on food or on sport stays a fact, whatever text goes by the same name", () => {
  const c = converted(copyOf({
    trait: [{ topic: "alimentation", name: "petit-déjeuner", value: "café seul" }, { topic: "Sport", name: "escalade", value: "depuis 2015" }, { topic: "programme", name: "jour de repos", value: "vendredi" }, { topic: "stratégie", name: "rythme", value: "trois fois" }],
    document: [{ kind: "nutrition", title: "Ce qu'on fait", load: "session" }, { kind: "portrait", title: "Toi", load: "session" }],
    document_version: [{ document_id: 1, body: "Des protéines à chaque repas." }, { document_id: 2, body: "Matinal." }],
    program: [{ spec: { title: "Force" }, at: "2027-01-04T18:00:00.000Z" }],
  }));
  assert.deepEqual(c.all("note").map((n) => [c.rows.label.find((l) => l.id === n.topic)!.code, n.title, n.recall]), [
    ["program", "Force", "session"], ["nutrition", "petit-déjeuner", "session"], ["sport", "escalade", "session"], ["other", "jour de repos", "session"], ["other", "rythme", "session"],
    ["nutrition", "Ce qu'on fait", "always"], ["portrait", "Toi", "session"],
  ]);
  assert.equal(c.report.left_out["the subject of a fact, that of a text the application shows in a place of its own"], 2);
});

test("facts, documents with who wrote each version, and the reviews of the morning are notes", () => {
  const c = converted(copyOf({
    trait: [{ topic: "santé", name: "allergie", value: "arachides", about: "nutrition" }, { name: "main", value: "gauchère", author: "person" }],
    document: [
      { kind: "strategy", title: "Moins de volume", load: "always", review_on: "2027-02-01", to_rewrite: true },
      { kind: "strategy", title: "Moins de volume", active: false },
      { kind: "strategy", title: "Moins de volume" },
    ],
    document_version: [{ document_id: 1, body: "Un" }, { document_id: 1, body: "Deux", author: "person", at: "2027-01-03T08:00:00.000Z" }, { document_id: 2, body: "Fini", at: "2026-11-02T08:00:00.000Z" }, { document_id: 3, body: "Autre" }],
    morning: [{ day: "2027-01-04", at: "2027-01-04T06:00:00.000Z", text: "On garde.", idea: "Une séance de moins ?" }, { day: "2027-01-05", at: "2027-01-05T06:00:00.000Z", text: "Repos.", undone: true }],
    program: [{ spec: { title: "Force" }, at: "2027-01-04T18:00:00.000Z" }],
  }));
  const notes = c.all("note").map((n) => [c.rows.label.find((l) => l.id === n.topic)!.name, n.title, n.text, n.recall, n.ended]);
  assert.deepEqual(notes, [
    ["programme", "Force", "", "session", null],
    ["santé", "allergie", "arachides", "session", null],
    ["autre", "main", "gauchère", "session", null],
    ["stratégie", "Moins de volume", "Deux", "always", null],
    ["stratégie", "Moins de volume", "Fini", "session", "2026-11-02"],
    ["stratégie", "Moins de volume (2)", "Autre", "session", null],
    ["matin", "2027-01-04", "On garde.", "search", null],
    ["idée", "2027-01-04", "Une séance de moins ?", "session", "2027-01-04"],
    ["matin", "2027-01-05", "Repos.", "search", null],
  ]);
  assert.deepEqual([c.all("note")[3]!.back_on, c.all("note")[3]!.to_check], ["2027-02-01", true]);
  assert.equal(c.one("tag").note, 2);
  const versions = c.all("change", { kind: "note", ref: 4 });
  assert.deepEqual(versions.map((x) => [c.one("save", { id: x.save }).author, (x.was as { row: { text: string } } | null)?.row.text ?? null]), [["coach", null], ["person", "Un"]]);
  assert.equal(c.one("save", { at: "2027-01-05T06:00:00.000Z" }).undone, true);
  assert.deepEqual(c.wrong, []);
});

const UPPER = { title: "Haut du corps", type: "musculation", days: [1], duration: "1 h", aim: "Tirer", exercises: [{ name: "tractions", sets: 4, reps: [6, 8], or: ["rowing", { name: "tirage", load: 40 }] }] };
const EASY = { title: "Footing", type: "course à pied", times: 2, when: "Le soir", optional: true };

test("each version of the program closes what it changed and opens what is new", () => {
  const c = converted(copyOf({
    program: [
      { spec: { title: "Force", summary: "Deux séances.", from: "2026-12-07", sessions: [UPPER, EASY] }, at: "2026-12-08T08:00:00.000Z" },
      { spec: { title: "Force", summary: "Deux séances.", from: "2026-12-07", sessions: [{ ...UPPER, days: [2] }, EASY] }, why: "Lundi est trop chargé", at: "2026-12-21T08:00:00.000Z" },
      { spec: { title: "Force", summary: "Deux séances.", from: "2026-12-07", sessions: [{ ...UPPER, days: [3], group: "Semaine A" }] }, why: "Plus de course", at: "2026-12-21T09:00:00.000Z" },
    ],
  }));
  assert.deepEqual(c.all("routine").map((r) => [r.title, r.was, r.days, r.times, r.every, r.part, r.from_day, r.to_day, r.why]), [
    ["Haut du corps", null, [1], null, 1, "", "2026-12-07", "2026-12-20", ""],
    ["Footing", null, [], 2, 1, "", "2026-12-07", "2026-12-20", "Plus de course"],
    ["Haut du corps", 1, [3], null, null, "Semaine A", "2026-12-21", null, "Plus de course"],
  ]);
  const last = c.all("step", { routine: 3 });
  assert.deepEqual(last.map((s) => [c.rows.label.find((l) => l.id === s.thing)!.name, s.rank, s.choice, s.dose]), [["tractions", 0, 0, { sets: 4, reps: [6, 8] }], ["rowing", 0, 1, {}], ["tirage", 0, 2, { load: 40 }]]);
  assert.deepEqual(c.all("value", { routine: 3 }).map((v) => [v.value, v.day]), [[60, "2027-01-07"]]);
  const changes = c.all("change", { kind: "routine", ref: 3 }).map((x) => [c.one("save", { id: x.save }).at, (x.was as { row: { why: string } } | null)?.row.why ?? null]);
  assert.deepEqual(changes, [["2026-12-21T08:00:00.000Z", null], ["2026-12-21T09:00:00.000Z", "Lundi est trop chargé"]], "changed twice on one day, both are known, and when");
  assert.deepEqual(c.report.left_out, {});
});

test("the words of the program are one note, and what is dated in it a moment", () => {
  const c = converted(copyOf({
    program: [{
      spec: {
        title: "Semi", summary: "Vers le semi.", from: "2027-01-04", sessions: [EASY],
        phases: [{ title: "Base", from: "2027-01-04", to: "2027-01-31", text: "Sans forcer." }, { title: "Après" }],
        blocks: [{ type: "text", title: "Règles", body: "Jamais deux jours durs." }, { type: "list", title: "Échauffement", items: ["Corde", "Gammes"] }, { type: "table", title: "Charge", columns: ["Semaine", "km"], rows: [["1", "20"]] }],
      },
    }],
  }));
  assert.equal(c.one("note").text, "Vers le semi.\n\n## Phases\n\n- Après\n\n## Règles\n\nJamais deux jours durs.\n\n## Échauffement\n\n- Corde\n- Gammes\n\n## Charge\n\n| Semaine | km |\n| --- | --- |\n| 1 | 20 |");
  const phase = c.one("moment");
  assert.deepEqual([phase.title, phase.start_day, phase.end_day, phase.text, c.label("event", "phase").code], ["Base", "2027-01-04", "2027-01-31", "Sans forcer.", "phase"]);
});

test("the sessions of this week and the next hold the place the program gives them", () => {
  const day = (title: string, start_day: string, more = {}) => ({ title, type: title === "Footing" ? "course à pied" : "musculation", start_day, end_day: start_day, ...more });
  const c = converted(copyOf({
    program: [{ spec: { title: "Force", sessions: [UPPER, EASY] }, at: "2026-12-08T08:00:00.000Z" }],
    planned: [
      day("Haut du corps", "2026-12-28"),
      day("Haut du corps", "2027-01-04"),
      day("Footing", "2027-01-04", { end_day: "2027-01-10", silence: "optional" }),
      day("Footing", "2027-01-08", { silence: "optional", why: "Vendredi plutôt" }),
      day("Escalade", "2027-01-11", { instead_of: "Haut du corps", type: "escalade" }),
      day("Haut du corps", "2027-01-12", { exercises: [{ name: "tractions", sets: 2 }] }),
      day("Footing", "2027-01-16", { end_day: "2027-01-17", silence: "optional" }),
    ],
  }));
  assert.deepEqual(c.all("moment").map((m) => [m.title, m.routine, m.slot]), [
    [null, 1, null], [null, 1, "1/2027-01-04/0"], [null, 2, "2/2027-01-04/0"], [null, 2, "2/2027-01-04/1"], ["Escalade", 1, "1/2027-01-11/0"], [null, 1, null], [null, 2, "2/2027-01-11/0"],
  ]);
  assert.deepEqual(c.all("change", { kind: "moment" }).map((x) => x.ref), [4, 5, 6, 7], "changed, or put elsewhere: the program leaves it alone");
  assert.deepEqual(c.all("step", { moment: 6 }).map((s) => s.dose), [{ sets: 2 }]);
  assert.equal(c.all("step", { moment: 2 }).length, 0);
});

test("what depends on the day keeps each of its choices, and the one that was taken", () => {
  const choices = [{ if: "l'épaule va bien", title: "2 km", duration: "50 min", measures: [{ name: "distance", subject: "natation", value: 2 }] }, { if: "elle fait mal", title: "Repos", rest: true }];
  const swim = { title: "Natation", type: "natation", start_day: "2027-01-08", end_day: "2027-01-08", choices };
  const c = converted(copyOf({ measure: [{ id: 1, name: "distance", subject: "natation", unit: "km" }], planned: [{ ...swim }, { ...swim, start_day: "2027-01-04", end_day: "2027-01-04", chosen: 1 }] }));
  assert.deepEqual(c.all("moment").map((m) => [m.title, m.one_of ?? null, m.status, m.condition ?? ""]), [
    ["Natation", null, "planned", ""], ["2 km", 1, "planned", "l'épaule va bien"], ["Repos", 1, "planned", "elle fait mal"],
    ["Natation", null, "planned", ""], ["2 km", 4, "done", "l'épaule va bien"], ["Repos", 4, "cancelled", "elle fait mal"],
  ]);
  assert.deepEqual(c.figures({ moment: 2 }), ["distance = 2", "durée = 50"]);
  assert.equal(c.label("activity", "repos").code, "rest");
});

test("what a watch gave comes once: filed, waiting, or erased", () => {
  const uid = (n: number) => `garmin-activity-${n}`;
  const c = converted(copyOf({
    measure: [RUN, { id: 2, name: "pas", unit: "", daily: "sum" }],
    message: [{ uid: uid(1), source: "watch", text: "10 km", state: "handled" }, { uid: uid(2), source: "watch", text: "5 km", state: "pending" }, { uid: uid(3), source: "watch", state: "nothing", text: "Trajet" }],
    message_link: [{ message_id: 1, kind: "entry", ref: 1 }, { message_id: 2, kind: "entry", ref: 3 }],
    entry: [
      { type: "running", title: "Course", day: "2027-01-03", uid: uid(1), auto: "activity", data: { source: "garmin", id: 1, kind: "running" }, replaced_by: 2 },
      { type: "course à pied", title: "Sortie longue", day: "2027-01-03", data: { checked: true } },
      { type: "running", title: "Course", day: "2027-01-05", uid: uid(2), auto: "waiting", data: { source: "garmin", id: 2, kind: "running" } },
      { type: "watch", title: "Watch", day: "2027-01-05", uid: "garmin-day-2027-01-05", auto: "day", text: "Bonne nuit", data: { hashes: { sleep: "x" } } },
    ],
    measure_value: [{ measure_id: 1, entry_id: 1, value: 10 }, { measure_id: 1, entry_id: 2, value: 10.2, guessed: false }, { measure_id: 1, entry_id: 3, value: 5, guessed: false }, { measure_id: 2, entry_id: 4, value: 8000 }],
    source_seen: [uid(1), uid(3), "measure-poids"].map((u) => ({ uid: u })),
  }));
  assert.deepEqual(c.all("moment").map((m) => [m.title, m.status]), [["Sortie longue", "done"], ["Course", "unsorted"]]);
  assert.deepEqual(c.all("seen").map((s) => [s.uid, s.moment, s.sorted, s.text]), [
    [uid(1), 1, true, "10 km"], [uid(2), 2, false, "5 km"], ["garmin-day-2027-01-05", null, true, "Bonne nuit"], [uid(3), null, true, "Trajet"], ["measure-poids", null, true, ""],
  ]);
  assert.equal((c.all("seen")[0]!.data as { checked?: boolean }).checked, true);
  assert.deepEqual(c.all("value").map((v) => [v.value, v.trust, v.day, v.source]), [[10.2, "told", null, null], [5, "measured", null, uid(2)], [8000, "measured", "2027-01-05", "garmin-day-2027-01-05"]]);
  assert.equal(c.rows.message.length, 0);
  assert.deepEqual(c.wrong, []);
});

test("a message says which write came of it, and that write what it gave", () => {
  const c = converted(copyOf({
    message: [{ text: "J'ai couru", at: "2027-01-05T20:00:00.000Z" }, { text: "Dix kilomètres", at: "2027-01-05T20:01:00.000Z" }, { text: "Bonjour", state: "nothing" }, { text: "Et demain ?", state: "pending" }],
    entry: [{ type: "note", title: "Course", day: "2027-01-05" }],
    document: [{ kind: "portrait", title: "Portrait" }],
    document_version: [{ document_id: 1, body: "Elle court." }],
    message_link: [1, 2].flatMap((id) => [{ message_id: id, kind: "entry", ref: 1 }, { message_id: id, kind: "document", ref: 1 }]),
    photo: [{ id: 7, day: "2027-01-05", caption: "Au parc", entry_id: 1 }],
  }));
  const saves = c.all("message").map((m) => (m.saves as number[])[0]);
  assert.deepEqual([saves[0] === saves[1], saves[2], saves[3]], [true, undefined, undefined]);
  assert.deepEqual(c.all("change", { save: saves[0] }).map((x) => [x.kind, x.ref, x.was]), [["moment", 1, null], ["note", 1, {}]]);
  assert.deepEqual([c.one("photo").id, c.one("photo").moment], [7, 1]);
  assert.match(String(c.all("message")[1]!.words), /dix kilometres/);
});

test("one figure in two units is brought to one, and two that have nothing in common stay apart", () => {
  const c = converted(copyOf({
    measure: [
      { id: 1, name: "distance", subject: "course à pied", unit: "km" }, { id: 2, name: "distance", subject: "natation", unit: "m" },
      { id: 3, name: "série", subject: "gainage", unit: "s", daily: "max" }, { id: 4, name: "série", subject: "corde", unit: "tours", daily: "max" },
    ],
    entry: [{ type: "course à pied", title: "", day: "2027-01-03" }, { type: "natation", title: "", day: "2027-01-04" }],
    measure_value: [{ measure_id: 1, entry_id: 1, value: 1.5 }, { measure_id: 2, entry_id: 2, value: 1500 }, { measure_id: 3, entry_id: 1, value: 60 }, { measure_id: 4, entry_id: 1, value: 100 }],
  }));
  assert.deepEqual(c.figures(), ["distance = 1.5", "série / gainage = 60", "série (corde) / corde = 100", "distance = 1.5"]);
  assert.deepEqual(c.report.converted_units, ["distance"]);
  assert.deepEqual(c.wrong, []);
});

test("a type is a session for all of its past as soon as one of them lasted, and a figure from memory never is", () => {
  const c = converted(copyOf({
    measure: [TIME, { id: 3, name: "charge", subject: "squat", unit: "kg", daily: "max" }],
    entry: [{ type: "tai-chi", title: "Au parc", day: "2027-01-02" }, { type: "tai-chi", title: "Salle", day: "2027-01-03" }, { type: "records", title: "Squat", day: "2024-05-01" }, { type: "humeur", title: "Bien", day: "2027-01-03" }],
    measure_value: [{ measure_id: 2, entry_id: 2, value: 60 }, { measure_id: 3, entry_id: 3, value: 120 }],
  }));
  assert.deepEqual(["tai-chi", "records", "humeur"].map((n) => c.one("label", { name: n }).kind), ["activity", "log", "log"]);
});

test("how complete a day of food was, an outing given in full, and what has no place any more", () => {
  const c = converted(copyOf({
    measure: [{ ...RUN }, { id: 2, name: ALL_OUT, unit: "", daily: "max" }],
    entry: [{ type: "course à pied", title: "10 km", day: "2027-01-03" }, { type: "course à pied", title: "Footing", day: "2027-01-05" }],
    measure_value: [{ measure_id: 1, entry_id: 1, value: 10 }, { measure_id: 2, entry_id: 1, value: 1 }, { measure_id: 1, entry_id: 2, value: 8 }, { measure_id: 2, entry_id: 2, value: 0 }],
    day_coverage: [{ day: "2027-01-03", domain: "nutrition", state: "complete" }, { day: "2027-01-04", domain: "nutrition", state: "partial" }, { day: "2027-01-04", domain: "sommeil", state: "complete" }],
    view: [{ spec: {} }],
  }));
  const told = c.all("value", { moment: null }).map((v) => [v.day, v.value]);
  assert.deepEqual(c.all("tag").map((t) => [t.moment, c.rows.label.find((l) => l.id === t.label)!.code]), [[1, "full"], [2, "easy"]]);
  assert.deepEqual(told, [["2027-01-03", 100], ["2027-01-04", 50]]);
  assert.deepEqual(c.report.left_out, { "a card added to Today": 1, "how complete a day was, outside of food": 1 });
});

test("a very old copy, without what came since, is read all the same", () => {
  const c = converted({
    person: [{ id: 1, name: "Léa", timezone: "Europe/Paris" }],
    entry: [{ id: 1, person_id: 1, type: "watch", title: "", day: "2025-01-01", end_day: null, time: null, text: "", data: {}, estimated: false, planned_id: null, replaced_by: null, uid: "garmin-day-2025-01-01", created_at: "2025-01-02" }],
    garmin_seen: [{ uid: "garmin-measure-poids" }],
  });
  assert.deepEqual([c.one("person").language, c.one("person").watch, c.one("person").body], ["fr", "always", true]);
  assert.deepEqual(c.all("seen").map((s) => s.uid), ["garmin-day-2025-01-01", "measure-poids"]);
  assert.equal(c.rows.moment.length, 0);
});

test("figures in another unit follow, and those nothing leads to stay on their own", () => {
  const weights = (unit: string) => converted(copyOf({
    measure: [{ name: "poids", unit, daily: "mean" }, { name: "poids (montre)", unit: "kg", daily: "mean" }],
    entry: [{ type: "mensurations", title: "Pesée", day: "2027-01-02" }, { type: "mensurations", title: "Balance", day: "2027-01-03" }],
    measure_value: [{ measure_id: 1, entry_id: 1, value: 154 }, { measure_id: 2, entry_id: 2, value: 70 }],
  }));
  const pounds = weights("lb");
  assert.deepEqual([pounds.all("label", { kind: "measure" }).map((l) => [l.name, l.unit, l.code]), pounds.wrong], [[["poids", "lb", "weight"]], []]);
  assert.deepEqual(pounds.all("value").map((v) => Math.round(v.value as number)), [154, 154]);
  const stones = weights("pierres");
  assert.deepEqual([stones.all("label", { kind: "measure" }).map((l) => [l.name, l.unit, l.code]), stones.figures(), stones.wrong], [[["poids", "pierres", "weight"], ["poids (montre)", "kg", null]], ["poids = 154", "poids (montre) = 70"], []]);
});

test("a figure changed of unit without a reason is seen", () => {
  const c = copyOf({ measure: [{ name: "poids", unit: "kg", daily: "mean" }], entry: [{ type: "mensurations", title: "Pesée", day: "2027-01-02" }], measure_value: [{ measure_id: 1, entry_id: 1, value: 62 }] });
  const { rows } = converted(c);
  rows.label.find((l) => l.name === "poids")!.unit = "%";
  assert.deepEqual(check(read(c), rows).filter((w) => w.includes("now in")), ['poids: a figure in "kg" is now in "%"']);
});

test("two sessions of one title are two, each with what it holds", () => {
  const sessions = [
    { title: "Haut du corps", group: "Semaine A", days: [1], duration: "1 h", exercises: [{ name: "tractions", sets: 4 }] },
    { title: "Haut du corps", group: "Semaine B", days: [3], duration: "45 min", exercises: [{ name: "dips", sets: 3 }] },
  ];
  const c = converted(copyOf({
    program: [{ spec: { title: "P", summary: "Un", sessions }, at: "2027-01-01T08:00:00.000Z" }, { spec: { title: "P", summary: "Deux", sessions }, at: "2027-01-03T08:00:00.000Z" }],
    planned: [{ title: "Haut du corps", start_day: "2027-01-06", end_day: "2027-01-06" }],
  }));
  assert.deepEqual(c.all("routine").map((r) => [r.title, r.part, r.to_day]), [["Haut du corps", "Semaine A", null], ["Haut du corps (2)", "Semaine B", null]]);
  assert.deepEqual(c.all("step").map((s) => [s.routine, c.rows.label.find((l) => l.id === s.thing)!.name]), [[1, "tractions"], [2, "dips"]]);
  assert.equal(c.one("moment").routine, 2, "the one of that day of the week");
  assert.deepEqual(c.wrong, []);
});

test("what is decided late in the evening is of that day, where they live", () => {
  const c = converted(copyOf({ program: [{ spec: { title: "P", sessions: [{ title: "Footing", days: [1] }] }, at: "2027-01-01T23:30:00.000Z" }] }));
  assert.equal(c.one("routine").from_day, "2027-01-02");
});

test("a session that only lasted something else keeps what the program puts in it", () => {
  const c = converted(copyOf({
    program: [{ spec: { title: "P", from: "2026-12-01", sessions: [{ title: "Footing", type: "course à pied", days: [3], duration: "1 h", aim: "Respirer", content: "Tu peux parler tout du long." }] }, at: "2026-12-01T08:00:00.000Z" }],
    planned: [{ title: "Footing", type: "course à pied", start_day: "2026-12-30", end_day: "2026-12-30", duration: "50 min" }, { title: "Footing", type: "course à pied", start_day: "2027-01-07", end_day: "2027-01-07", duration: "45 min" }],
  }));
  assert.deepEqual(c.all("moment").map((m) => [m.how, m.aim]), [["50 min\n\nTu peux parler tout du long.", "Respirer"], [null, null]]);
});

test("a trek longer than planned ends when it ended", () => {
  const c = converted(copyOf({ planned: [{ title: "Trek", type: "randonnée", start_day: "2027-01-01", end_day: "2027-01-01" }], entry: [{ type: "randonnée", title: "Trek", day: "2027-01-01", end_day: "2027-01-04", planned_id: 1 }] }));
  const m = c.one("moment");
  assert.deepEqual([m.start_day, m.end_day, m.done_on, c.wrong], ["2027-01-01", "2027-01-04", "2027-01-01", []]);
});

test("measures of their own that go by the name of one of the application add up", () => {
  const c = converted(copyOf({
    measure: [{ name: "douleur", unit: "/10", daily: "max" }, { name: "portions", unit: "", daily: "sum" }, { name: "taille debout", unit: "coudées", daily: "last" }, { name: "temps", unit: "min", aliases: ["effort"] }, { name: "effort", unit: "/10", daily: "mean" }],
    person: { height: 172 },
    entry: [{ type: "ressenti", title: "Genou", day: "2027-01-02" }, { type: "repas", title: "Curry", day: "2027-01-02", data: { dishes: [{ name: "curry", portions: 2 }] } }],
    dish: [{ name: "curry", data: {} }],
    event: [{ title: "Épaule", start_day: "2027-01-03", pain: { place: "épaule", side: "right", levels: [{ day: "2027-01-03", level: 6 }] } }],
    measure_value: [{ measure_id: 1, entry_id: 1, value: 4 }, { measure_id: 2, entry_id: 2, value: 3 }, { measure_id: 4, entry_id: 1, value: 40 }, { measure_id: 5, entry_id: 1, value: 7 }],
  }));
  assert.deepEqual(c.wrong, []);
  assert.deepEqual(c.figures().toSorted(), ["douleur / épaule à droite = 6", "douleur = 4", "effort = 7", "portions / curry = 2", "portions = 3", "taille debout (cm) = 172", "temps = 40"].toSorted());
});

test("choices nobody settled count nothing, whatever was said of that day", () => {
  const c = converted(copyOf({
    measure: [RUN],
    planned: [{ title: "Course", type: "course à pied", start_day: "2027-01-02", end_day: "2027-01-02", choices: [{ if: "le genou va bien", title: "10 km" }, { if: "il fait mal", title: "Repos", rest: true }] }],
    entry: [{ type: "note", title: "Repos", day: "2027-01-02", planned_id: 1 }],
    measure_value: [{ measure_id: 1, planned_id: 1, value: 10 }],
  }));
  assert.deepEqual(c.figures(), []);
});

test("words on a goal keep their title when it says something, and what is left out is counted", () => {
  const c = converted(copyOf({
    person: { goals: [{ title: "Tenir un semi", measures: [], strength: false }] },
    document: [{ kind: "goal", title: "Mes objectifs" }, { kind: "goal", title: "Après l'été", review_on: "2027-03-01", to_day: "2027-09-01" }],
    document_version: [{ document_id: 1, body: "Me sentir légère." }, { document_id: 2, body: "Reprendre l'escalade." }],
  }));
  assert.equal(c.one("goal").text, "Me sentir légère.\n\n## Après l'été\n\nReprendre l'escalade.");
  assert.deepEqual(c.report.left_out, { "when to look at the goals in words again": 1, "the days the goals in words hold": 1 });
});

test("each thing a measure is about keeps how it was described", () => {
  const c = converted(copyOf({ measure: [{ name: "charge", subject: "squat", unit: "kg", daily: "max", description: "Barre comprise." }, { name: "charge", subject: "presse", unit: "kg", daily: "max", description: "Chariot compris." }] }));
  assert.equal((c.label("measure", "charge").card as { description: string }).description, "squat : Barre comprise.\npresse : Chariot compris.");
});
