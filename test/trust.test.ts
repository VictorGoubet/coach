import assert from "node:assert/strict";
import { test } from "node:test";
import { essential, more } from "../src/server/coach/context.ts";
import type { Activity, WatchValue } from "../src/server/data/model.ts";
import { save } from "../src/server/memory/save.ts";
import { direction } from "../src/server/progress/direction.ts";
import { stats } from "../src/server/progress/stats.ts";
import { trends } from "../src/server/progress/trends.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { allCards } from "../src/server/training/cards.ts";
import { FIGURES } from "../src/server/training/names.ts";
import { sessionPage } from "../src/server/training/session.ts";
import { fakeStore } from "./helpers.ts";

const seen = (subject: string, of: string, part: string, sets: number, reps: number, load: number): WatchValue[] => [
  { ...FIGURES.sets, subject, of, part, value: sets }, { ...FIGURES.reps, subject, of, value: reps }, { ...FIGURES.load, subject, of, value: load }, { ...FIGURES.muscle, subject: part, value: sets },
];
/** The watch believes in shrugs nobody did. */
const gym = (id: string, day: string): Activity => ({
  id, kind: "strength_training", name: "", day, text: "gym", recognised: "Exercises: SHRUG 133 kg",
  values: [{ key: "duration", unit: "min", daily: "sum", value: 60 }, { key: "sets", unit: "", daily: "sum", value: 9 }, ...seen("shrug", "shrug", "muscle_traps", 5, 50, 133)],
});
const program = { title: "Force", sessions: [{ title: "Jambes", type: "musculation", days: [2], duration: "1 h", aim: "Force", exercises: [
  { name: "presse à cuisses", sets: 4, reps: [8, 12] as [number, number], load: 140, gear: "presse inclinée" },
  { name: "leg curl", or: [{ name: "hip thrust", load: 80 }], sets: 3, reps: 10, load: 45 },
  { name: "gainage", sets: 3, reps: 45, unit: "s" },
  { name: "rameur", reps: 2, unit: "km" },
] }, { title: "Footing", type: "course à pied", duration: "10 km", aim: "Ta seule sortie soutenue" }] };

test("without trust in what the watch recognises, it is shown nowhere, and comes back when trusted again", async () => {
  const { store } = await fakeStore();
  await saveActivities(store, "garmin", [gym("1", "2026-12-15"), gym("2", "2026-12-21")], false);
  const shown = async () => {
    const cards = JSON.stringify(await allCards(store, []));
    const all = [cards, JSON.stringify(await trends(store, "90")), await more(store), JSON.stringify(await store.followed()), JSON.stringify(await store.entries("2026-12-01", "2026-12-24")), JSON.stringify(await store.typesToLearn())];
    return all.map((text) => /shrug|haussement|trap|133/i.test(text));
  };
  assert.deepEqual(await shown(), [true, true, true, true, true, true].map((_, i) => i !== 5), "seen as long as it is trusted");
  await save(store, { person: { watch_exercises: false } });
  assert.deepEqual(await shown(), Array(6).fill(false));
  assert.equal((await stats(store, { name: "durée", agg: "sum" })).value, 120);
  assert.equal((await stats(store, { name: "séries", agg: "sum" })).value, 18, "the totals stay");
  assert.match(await more(store), /do not trust the exercises[\s\S]*never ask them to confirm/i);
  assert.doesNotMatch(`${await essential(store)}${JSON.stringify(await direction(store))}`, /shrug/i);
  await save(store, { person: { watch_exercises: true } });
  assert.equal((await shown())[0], true);
});

test("the coach is neither told nor asked about exercises that are not trusted", async () => {
  const { store } = await fakeStore();
  await save(store, { person: { watch_exercises: false } });
  await saveActivities(store, "garmin", [gym("1", "2026-12-23")], true);
  const [message] = await store.pending();
  assert.equal(message!.text, "gym");
  const saved = await save(store, { messages: [message!.id], entries: [{ type: "musculation", title: "Jambes", day: "2026-12-23" }] });
  assert.equal(saved.ask_what_the_watch_saw, undefined);
});

test("a session done as planned, except what they say, takes the place of what the watch saw", async () => {
  const { store, ids } = await fakeStore();
  const [planned] = ids(await save(store, { program, planned: [{ title: "Jambes", type: "musculation", start: "2026-12-22", silence: "done" }] }), "planned");
  await saveActivities(store, "garmin", [gym("1", "2026-12-22")], true);
  const [message] = await store.pending();
  const entry = { type: "musculation", title: "Jambes", day: "2026-12-22", planned_id: planned!, as_planned: true };
  const saved = await save(store, { messages: [message!.id], entries: [{ ...entry, except: [{ was: "presse à cuisses", is: { load: 150 } }, { was: "leg curl", is: { name: "hip thrust" } }, { is: { name: "mollets debout", sets: 2, reps: 15 } }] }] });
  assert.deepEqual((saved.noted_as_planned as { exercises: string[] }[])[0]!.exercises, ["presse à cuisses, 4 sets, 32 reps in all, 150 kg", "hip thrust, 3 sets, 30 reps in all, 80 kg", "gainage, 3 sets", "mollets debout, 2 sets, 30 reps in all"]);
  assert.equal(saved.ask_what_the_watch_saw, undefined);
  const of = (name: string, subject: string) => stats(store, { name, subject, agg: "max" }).catch(() => ({ value: null, estimated: undefined }));
  assert.deepEqual([(await of("charge max par exercice", "presse à cuisses")).value, (await of("séries par exercice", "haussements d'épaules")).value], [150, null]);
  assert.equal((await of("charge max par exercice", "presse à cuisses")).estimated, undefined, "told, not guessed");
  await saveActivities(store, "garmin", [gym("1", "2026-12-22")], true);
  assert.doesNotMatch(JSON.stringify(await store.entries("2026-12-22", "2026-12-22")), /133/, "the watch does not bring it back");
  const press = (await sessionPage(store, "program", 1)).blocks[0]!.steps[0]!.options[0]!;
  assert.deepEqual([press.last?.load, press.last?.sets, press.last?.reps, press.last?.guessed], [150, 4, 8, false]);

  const again = await save(store, { entries: [{ ...entry, replaces: (saved.entries as number[])[0]! }] });
  assert.match(JSON.stringify(again.noted_as_planned), /140 kg.*leg curl/);
  await assert.rejects(save(store, { entries: [{ ...entry, except: [{ was: "tractions", is: null }] }] }), /No exercise is called "tractions".*presse à cuisses/);
  await assert.rejects(save(store, { entries: [{ type: "gym", title: "Autre chose", as_planned: true }] }), /nothing planned to go by/);
  await assert.rejects(save(store, { entries: [{ type: "gym", title: "Jambes", except: [{ was: "leg curl", is: null }] }] }), /as_planned: true/);
});

test("the aim and the length of the program leave a session that differs, unless it has its own", async () => {
  const { store, ids } = await fakeStore();
  await save(store, { program });
  const run = { title: "Footing", type: "course à pied", silence: "done" as const };
  const saved = ids(await save(store, { planned: [
    { ...run, start: "2026-12-24" }, { ...run, start: "2026-12-25", content: "Tout doux." }, { ...run, start: "2026-12-26", duration: "35 min", aim: "Récupérer" },
    { ...run, start: "2026-12-27", choices: [{ if: "ça va", title: "10 km" }, { if: "ça tire", title: "5 km", duration: "30 min", exercises: [{ name: "footing facile", reps: 5, unit: "km" }] }] },
  ] }), "planned");
  const told = async (id: number) => { const { aim, duration } = await sessionPage(store, "planned", id); return [duration, aim]; };
  assert.deepEqual(await Promise.all(saved.map(told)), [["10 km", "Ta seule sortie soutenue"], [null, null], ["35 min", "Récupérer"], [null, null]]);
  await save(store, { planned: [{ id: saved[3]!, choose: 2 }] });
  assert.deepEqual([await told(saved[3]!), (await sessionPage(store, "planned", saved[3]!)).blocks.length], [["30 min", null], 1]);

  const [legs] = ids(await save(store, { planned: [{ title: "Jambes", type: "musculation", start: "2026-12-29", silence: "done" }] }), "planned");
  await save(store, { adjust: [{ planned_id: legs!, was: "leg curl", is: null }] });
  assert.deepEqual(await told(legs!), ["1 h", "Force"], "one exercise less keeps them");
  assert.equal((await store.agreedSessions()).length, 2);
});
