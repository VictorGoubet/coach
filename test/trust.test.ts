import assert from "node:assert/strict";
import { test } from "node:test";
import { essential, more } from "../src/server/coach/context.ts";
import type { Activity, WatchValue } from "../src/server/data/model.ts";
import { save } from "../src/server/memory/save.ts";
import { momentPage } from "../src/server/page/moment.ts";
import { direction } from "../src/server/progress/direction.ts";
import { stats } from "../src/server/progress/stats.ts";
import { trends } from "../src/server/progress/trends.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { allCards } from "../src/server/training/cards.ts";
import { FIGURES } from "../src/server/training/names.ts";
import { sessionPage } from "../src/server/training/session.ts";
import { fakeStore } from "./helpers.ts";

const seen = (subject: string, of: string, part: string, sets: number, reps: number, load: number): WatchValue[] => [
  { ...FIGURES.sets, subject, of, part, value: sets }, { ...FIGURES.reps, subject, of, value: reps }, { ...FIGURES.load, subject, of, value: load },
];
/** The watch believes in shrugs nobody did. */
const gym = (id: string, day: string): Activity => ({
  id, kind: "strength_training", name: "", day, text: "gym", recognised: "Exercises: SHRUG 133 kg",
  values: [{ key: "duration", unit: "min", daily: "sum", value: 60 }, { key: "sets", unit: "", daily: "sum", value: 9 }, ...seen("shrug", "shrug", "muscle_traps", 5, 50, 133)],
});
const program = {
  notes: [{ topic: "program", title: "Force", text: "" }],
  routines: [
    { title: "Jambes", activity: "musculation", days: [2], aim: "Force", figures: { duration: 60 }, steps: [
      { name: "presse à cuisses", sets: 4, reps: [8, 12] as [number, number], load: 140, gear: "presse inclinée" },
      { name: "leg curl", or: [{ name: "hip thrust", load: 80 }], sets: 3, reps: 10, load: 45 },
      { name: "gainage", sets: 3, reps: 45, unit: "s" },
      { name: "rameur", reps: 2, unit: "km" },
    ] },
    { title: "Footing", activity: "course à pied", aim: "Ta seule sortie soutenue", figures: { duration: 50 } },
  ],
};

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
  assert.equal((await stats(store, { measure: "durée", agg: "sum" })).value, 120);
  assert.equal((await stats(store, { measure: "séries", agg: "sum" })).value, 18, "the totals stay");
  assert.match(await more(store), /do not trust the exercises[\s\S]*never ask them to confirm/i);
  assert.doesNotMatch(`${await essential(store)}${JSON.stringify(await direction(store))}`, /shrug/i);
  await save(store, { person: { watch_exercises: true } });
  assert.equal((await shown())[0], true);
});

test("the coach is neither told nor asked about exercises that are not trusted", async () => {
  const { store } = await fakeStore();
  await save(store, { person: { watch_exercises: false } });
  await saveActivities(store, "garmin", [gym("1", "2026-12-23")], true);
  const [activity] = await store.unsorted();
  assert.equal(activity!.text, "gym");
  const saved = await save(store, { moments: [{ id: activity!.moment, activity: "musculation", title: "Jambes" }] });
  assert.equal(saved.ask_what_the_watch_saw, undefined);
});

test("a session done as planned, except what they say, takes the place of what the watch saw", async () => {
  const { store, ids } = await fakeStore();
  const [planned] = ids(await save(store, {
    moments: [{ activity: "musculation", title: "Jambes", day: "2026-12-22", status: "planned", routine: "Jambes" }],
    ...program,
  }), "moments");
  await saveActivities(store, "garmin", [gym("1", "2026-12-22")], true);
  const saved = await save(store, { moments: [{ id: planned!, as_planned: true, of: {
    "presse à cuisses": { load: 150 }, "hip thrust": { instead_of: "leg curl" }, "mollets debout": { sets: 2, reps: 15 },
  } }] });
  assert.deepEqual((saved.noted_as_planned as { exercises: string[] }[])[0]!.exercises, ["presse à cuisses, 4 sets, 32 reps in all, 150 kg", "hip thrust, 3 sets, 30 reps in all, 80 kg", "gainage, 3 sets", "mollets debout, 2 sets, 30 reps in all"]);
  assert.equal(saved.ask_what_the_watch_saw, undefined);
  const of = (name: string, subject: string) => stats(store, { measure: name, of: subject, agg: "max" }).catch(() => ({ value: null, estimated: undefined }));
  assert.deepEqual([(await of("charge max par exercice", "presse à cuisses")).value, (await of("séries par exercice", "haussements d'épaules")).value], [150, null]);
  assert.equal((await of("charge max par exercice", "presse à cuisses")).estimated, undefined, "told, not guessed");
  await saveActivities(store, "garmin", [gym("1", "2026-12-22")], true);
  assert.doesNotMatch(JSON.stringify(await store.entries("2026-12-22", "2026-12-22")), /133/, "the watch does not bring it back");
  const press = (await sessionPage(store, (await store.agreedSessions())[0]!.id)).blocks[0]!.steps[0]!.options[0]!;
  assert.deepEqual([press.last?.load, press.last?.sets, press.last?.reps, press.last?.guessed], [150, 4, 8, false]);

  const again = await save(store, { moments: [{ id: planned!, as_planned: true }] });
  assert.match(JSON.stringify(again.noted_as_planned), /140 kg.*leg curl/);
  await assert.rejects(save(store, { moments: [{ id: planned!, as_planned: true, of: { tractions: null } }] }), /No exercise is called "tractions".*presse à cuisses/);
  await assert.rejects(save(store, { moments: [{ activity: "gym", title: "Autre chose", as_planned: true, routine: null }] }), /nothing planned to go by/);
});

test("the aim and the length of the program leave a session that differs, unless it has its own", async () => {
  const { store, ids } = await fakeStore();
  await save(store, program);
  const saved = ids(await save(store, { moments: [
    { activity: "course à pied", title: "Footing", day: "2026-12-24", status: "planned", routine: "Footing" },
    { activity: "course à pied", title: "Footing", day: "2026-12-25", how: "Tout doux.", routine: "Footing" },
    { activity: "course à pied", title: "Footing", day: "2026-12-26", aim: "Récupérer", planned: { duration: 35 }, routine: "Footing" },
    {
      activity: "course à pied",
      title: "Footing",
      day: "2026-12-27",
      routine: "Footing",
      choices: [
        { if: "ça va", activity: "course à pied", title: "10 km" },
        { if: "ça tire", activity: "course à pied", title: "5 km", steps: [{ name: "footing facile", reps: 5, unit: "km" }], planned: { duration: 30 } },
      ],
    },
  ] }), "moments");
  const told = async (id: number) => { const { aim, duration } = (await momentPage(store, id)).session!; return [duration, aim]; };
  assert.deepEqual(await Promise.all(saved.map(told)), [["50 min", "Ta seule sortie soutenue"], [null, null], ["35 min", "Récupérer"], [null, null]]);
  await save(store, { moments: [{ id: (await store.plannedById([saved[3]!]))[0]!.choices[1]!.id, choose: true }] });
  assert.deepEqual([await told(saved[3]!), (await momentPage(store, saved[3]!)).session!.blocks.length], [["30 min", null], 1]);

  const [legs] = ids(await save(store, { moments: [{ activity: "musculation", title: "Jambes", day: "2026-12-29", routine: "Jambes" }] }), "moments");
  await save(store, { moments: [{ id: legs!, steps: { "leg curl": null } }] });
  assert.deepEqual(await told(legs!), ["1 h", "Force"], "one exercise less keeps them");
  assert.equal((await store.agreedSessions()).length, 2);
});
