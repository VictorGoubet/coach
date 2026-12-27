import assert from "node:assert/strict";
import { test } from "node:test";
import { essential, more } from "../src/server/coach/context.ts";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { direction } from "../src/server/progress/direction.ts";
import { stats } from "../src/server/progress/stats.ts";
import { rhythmOf } from "../src/server/sources/fit.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { addDays } from "../src/server/time.ts";
import { allCards } from "../src/server/training/cards.ts";
import { fakeStore } from "./helpers.ts";


const TODAY = "2026-12-24";
const rising = (name: string, values: number[]) => values.map((value, i) => ({ log: "bilan", title: "Bilan", day: addDays(TODAY, -40 + i * 9), figures: { [name]: value } }));

test("the verdict answers for the first goal, never from a figure tied to something else", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: [{ kind: "measure", name: "VO2 max", unit: "", daily: "mean" }, { kind: "measure", name: "tour de taille", unit: "cm", daily: "mean" }],
    moments: [...rising("VO2 max", [44, 45, 46, 47, 48]), ...[2, 5, 9, 12, 16, 19].map((n) => ({ activity: "course à pied", title: "Footing", day: addDays(TODAY, -n), status: "planned" as const }))],
    goals: [{ title: "Buts", text: "Plus sec, puis un semi." }],
  });
  assert.equal((await direction(store))!.verdict, "unmeasured", "more breath alone proves nothing");
  await assert.rejects(save(store, { goals: [{ title: "Plus sec", told_by: [{ measure: "tour de taille" }] }] }), /say where "tour de taille" should go/);
  await save(store, { goals: [{ title: "Plus sec", told_by: [] }, { title: "Un semi", told_by: [{ measure: "VO2 max" }] }] });
  const found = (await direction(store))!;
  assert.deepEqual([found.verdict, found.goals.map((g) => g.way), found.beside], ["unmeasured", [null, 1], []]);
  assert.match(await essential(store), /UNMEASURED for their first goal, "Plus sec"[\s\S]*Goal 1, "Plus sec": UNMEASURED, nothing is linked[\s\S]*Goal 2, "Un semi": VO2 max going the right way/);
  await save(store, { goals: [{ title: "Plus sec", told_by: [{ measure: "tour de taille", better: "down" }] }] });
  assert.match(await essential(store), /UNMEASURED so far: tour de taille must be noted 4 times[\s\S]*tied to no goal[^\n]*VO2 max/);
  await save(store, { moments: [
    { log: "bilan", title: "Bilan", day: "2026-11-14", figures: { "tour de taille": 90 } },
    { log: "bilan", title: "Bilan", day: "2026-11-23", figures: { "tour de taille": 89 } },
    { log: "bilan", title: "Bilan", day: "2026-12-02", figures: { "tour de taille": 88 } },
    { log: "bilan", title: "Bilan", day: "2026-12-11", figures: { "tour de taille": 87 } },
    { log: "bilan", title: "Bilan", day: "2026-12-20", figures: { "tour de taille": 86 } },
  ] });
  assert.equal((await direction(store))!.verdict, "forward");
  await save(store, { person: { body: false } });
  assert.deepEqual((await direction(store))!.goals, [], "a goal of the body is hidden with it");
});

test("the loads of two months tell of strength, however often they train", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: [{ kind: "measure", name: "charge", unit: "kg", daily: "max" }, { kind: "exercise", name: "traction lestée" }],
    moments: Array.from({ length: 40 }, (_, i) => ({ activity: "musculation", title: "Tirage", day: addDays(TODAY, i - 40), of: { "traction lestée": { charge: 10 + i / 4 } } })),
    notes: [{ topic: "program", title: "Force", text: "" }],
    routines: [{ title: "Tirage", activity: "musculation", steps: [{ name: "traction lestée", sets: 1, reps: 5, load: 10 }] }],
    goals: [{ title: "Force", told_by: [{ measure: "charge max par exercice", better: "up" }] }],
  });
  assert.equal((await direction(store))!.goals[0]!.way, 1);
});

test("a goal to stay the same is a range, and being in it is the right way", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: [{ kind: "measure", name: "masse musculaire", unit: "kg", daily: "mean" }],
    moments: [
      { log: "bilan", title: "Bilan", day: "2026-11-14", figures: { "masse musculaire": 60 } },
      { log: "bilan", title: "Bilan", day: "2026-11-23", figures: { "masse musculaire": 60.2 } },
      { log: "bilan", title: "Bilan", day: "2026-12-02", figures: { "masse musculaire": 59.9 } },
      { log: "bilan", title: "Bilan", day: "2026-12-11", figures: { "masse musculaire": 60.1 } },
      { log: "bilan", title: "Bilan", day: "2026-12-20", figures: { "masse musculaire": 60 } },
    ],
    targets: [{ measure: "masse musculaire", value: 59, max: 61 }],
    goals: [{ title: "Garder mon muscle", told_by: [{ measure: "masse musculaire" }] }],
  });
  assert.deepEqual((await direction(store))!.goals.map((g) => g.way), [1]);
  assert.match(await essential(store), /masse musculaire in the range they want to stay in/);
});

test("a goal follows its measure when two are merged, and loses it when it is erased", async () => {
  const { store } = await fakeStore();
  await save(store, {
    labels: [{ kind: "measure", name: "taille", unit: "cm", daily: "mean" }, { kind: "measure", name: "tour", unit: "cm", daily: "mean" }],
    goals: [{ title: "Plus sec", told_by: [{ measure: "tour", better: "down" }] }],
  });
  const [into] = (await store.measures()).map((m) => m.id);
  await save(store, { labels: [{ kind: "measure", name: "taille", merge: ["tour"] }] });
  assert.deepEqual((await store.person()).goals[0]!.measures.map((m) => m.id), [into]);
});

test("until a way is chosen, nothing of the program shows and nothing counts", async () => {
  const { store, ids } = await fakeStore();
  const [id] = ids(await save(store, {
    labels: [{ kind: "measure", name: "distance", unit: "km", daily: "sum" }],
    moments: [
      {
        activity: "course à pied",
        title: "Footing",
        day: "2026-12-25",
        optional: true,
        planned: { distance: 10 },
        routine: "Footing",
        choices: [
          { if: "tu es en forme", activity: "course à pied", title: "10 km", planned: { distance: 10 } },
          { if: "tu es fatigué", activity: "course à pied", title: "5 km", planned: { distance: 5 } },
        ],
      },
    ],
    notes: [{ topic: "program", title: "Course", text: "" }],
    routines: [{ title: "Footing", activity: "course à pied", steps: [{ name: "allure soutenue", reps: 10, unit: "km" }] }],
  }), "moments");
  const [open] = await store.plannedById([id!]);
  assert.deepEqual([open!.exercises, open!.measures, open!.adapted], [[], [], false]);
  const context = await essential(store);
  assert.match(context, /## Tomorrow\n[^\n]*NOT CHOSEN YET, ask that day: \[moment \d+\] if tu es en forme: 10 km; \[moment \d+\] if tu es fatigué: 5 km/);
  await save(store, { moments: [{ id: id!, start: "2026-12-23" }] });
  assert.equal((await stats(store, { measure: "distance", agg: "sum" })).value, null);
  await save(store, { moments: [{ id: open!.choices[1]!.id, choose: true }, { id: id!, status: "done" }] });
  assert.equal((await stats(store, { measure: "distance", agg: "sum" })).value, 5);
});

test("what a watch recorded is only quoted by the entry that took its place", async () => {
  const { store, ids, say } = await fakeStore();
  await saveActivities(store, "garmin", ["1", "2"].map((n) => ({ id: n, kind: "running", name: "", day: `2026-12-2${n}`, text: `course ${n}`, values: [] })), true);
  const [first, second] = await store.unsorted();
  const words = await say("Pour la montre, regarde les répétitions et les séries de lundi.");
  const written = ids(await save(store, {
    messages: [words],
    moments: [{ id: first!.moment, activity: "course", title: "Footing 1" }, { id: second!.moment, activity: "course", title: "Footing 2" }, { log: "musculation", title: "Dos", day: "2026-12-23" }],
  }), "moments");
  const said = async (id: number) => ((await show(store, "moment", id)).said as { text: string }[]).map((m) => m.text.slice(0, 8));
  assert.deepEqual(await Promise.all(written.map(said)), [["course 1", "Pour la "], ["course 2", "Pour la "], ["Pour la "]]);
  const brief = await show(store, "moment", written[0]!) as { said: { text: string }[]; other_messages: number[] };
  assert.deepEqual([brief.said.map((m) => m.text), brief.other_messages], [["course 1", "Pour la montre, regarde les répétitions et les séries de lundi."], undefined]);
});

test("an event only asks for its sessions again when something changes for them", async () => {
  const { store, ids } = await fakeStore();
  await save(store, { moments: [{ activity: "course à pied", title: "Footing", day: "2026-12-26" }] });
  const saved = await save(store, { moments: [{ title: "Mollet", event: "other", end: null, effect: "adapt", of: { mollet: { pain: 5 } } }] });
  const [id] = ids(saved, "moments");
  const asks = async (change: object) => "sessions_during" in (await save(store, { moments: [{ id: id!, ...change }] }));
  assert.ok("sessions_during" in saved);
  assert.deepEqual([await asks({ text: "Un peu mieux" }), await asks({ day: "2026-12-25", of: { mollet: { pain: 3 } } }), await asks({ day: "2026-12-26", of: { mollet: { pain: 6 } } }), await asks({ effect: "lighter" })], [false, false, true, true]);
});

test("the coach sees exercises only, with the load of the program until one is noted", async () => {
  const { store } = await fakeStore();
  await save(store, {
    notes: [{ topic: "program", title: "Tout", text: "" }],
    routines: [
      {
        title: "Mix",
        activity: "other",
        steps: [
          { name: "départ tranquille", reps: 10, unit: "min" },
          { name: "yoga", reps: 30, unit: "min" },
          { name: "leg curl", sets: 3, reps: 10, load: 45 },
          { name: "gainage", sets: 3, reps: 45, unit: "s" },
          { name: "exercice maison", sets: 3, reps: 12 },
        ],
      },
    ],
  });
  const cards = (await allCards(store, (await store.agreedSessions()).flatMap((s) => s.exercises ?? []))) as { name: string; usual: number | null; usual_from?: string }[];
  assert.deepEqual(cards.map((c) => c.name), ["leg curl", "gainage", "exercice maison"]);
  assert.deepEqual([cards[0]!.usual, cards[1]!.usual], [45, null]);
  assert.match(cards[0]!.usual_from!, /program/);
});

test("the rhythm of a session is worked out from its sets", () => {
  assert.deepEqual(rhythmOf([{ exercise: "ROW", seconds: 30, rest_after: 90 }, { exercise: "ROW", seconds: 40, rest_after: 120 }, { exercise: "ROW", seconds: 35 }]), { sets: 3, median_seconds_per_set: 35, median_seconds_of_rest: 120 });
});

test("as planned means the load they lifted since, not the one the program still gives", async () => {
  const { store, on } = await fakeStore();
  on("2026-12-01");
  await save(store, {
    notes: [{ topic: "program", title: "Force", text: "" }],
    routines: [{ title: "Haut", activity: "other", steps: [{ name: "développé couché", sets: 4, reps: 8, load: 60 }] }],
  });
  on("2026-12-08");
  await save(store, { moments: [{ activity: "musculation", title: "Haut", day: "2026-12-08", of: { "développé couché": { load: 65 } }, as_planned: true, routine: "Haut" }] });
  on("2026-12-15");
  assert.match(JSON.stringify((await save(store, { moments: [{ activity: "musculation", title: "Haut", day: "2026-12-15", as_planned: true, routine: "Haut" }] })).noted_as_planned), /65 kg/);
  assert.match(await more(store), /Lifted more than the program says[^\n]*65 kg on 2026-12-15, 60 in the program/);
  await save(store, { routines: [{ title: "Haut", steps: { "développé couché": { load: 50 } }, why: "Semaine légère" }] });
  on("2026-12-22");
  assert.match(JSON.stringify((await save(store, { moments: [{ activity: "musculation", title: "Haut", day: "2026-12-22", as_planned: true, routine: "Haut" }] })).noted_as_planned), /50 kg/, "a load agreed since wins");
});

test("a session moved in the program shows what its summary still says", async () => {
  const { store } = await fakeStore();
  await save(store, { notes: [{ topic: "program", title: "Force", text: "Renfo le mercredi." }], routines: [{ title: "Renfo", activity: "other", days: [3] }] });
  const saved = await save(store, { routines: [{ title: "Renfo", days: [2], why: "Mercredi ne va plus" }] });
  assert.equal(saved.program_summary_still_says, "Renfo le mercredi.");
});

test("after a deletion, a document with nothing to change is settled by purge_history alone", async () => {
  const { store, say, ids } = await fakeStore();
  const saved = await save(store, { messages: [await say("something private")], notes: [{ topic: "strategy", title: "Plan", text: "Swim a mile", recall: "always" }] });
  const [id] = ids(saved, "notes");
  await forget(store, { messages: [1] });
  assert.equal((await store.documents()).find((d) => d.id === id)?.to_rewrite, true);
  await save(store, { notes: [{ id: id!, purge_history: true }] });
  assert.equal((await store.documents()).find((d) => d.id === id)?.to_rewrite, false);
});

test("a session taken out counts against the goal, unless something took its place", async () => {
  const { store } = await fakeStore();
  const run = { activity: "course à pied", title: "Footing", status: "planned" as const };
  await save(store, { routines: [{ title: "Footing", activity: "course à pied", days: [1, 3] }] });
  const days = ["2026-11-30", "2026-12-02", "2026-12-07", "2026-12-09", "2026-12-14", "2026-12-16"];
  await save(store, { moments: days.map((day, i) => ({ ...run, day, ...(i > 2 ? { status: "cancelled" as const } : {}) })) });
  const work = async () => { const { done, expected, dropped } = (await direction(store))!.work!; return [done, expected, dropped]; };
  assert.deepEqual(await work(), [3, 3, 3]);
  assert.equal((await direction(store))!.verdict, "holding");
  assert.match(await essential(store), /3 of 3 planned sessions, 3 only assumed\. 3 more were taken out and replaced by nothing: that makes 3 of 6\./);
  await save(store, { moments: [{ ...run, day: "2026-12-04" }, { activity: "natation", title: "Piscine", day: "2026-12-15", figures: { durée: 40 } }] });
  assert.deepEqual(await work(), [4, 4, 1], "one went to another week, one became something else");
  await save(store, { moments: [{ title: "Grippe", event: "other", start: "2026-12-14", end: "2026-12-20", effect: "pause" }] });
  assert.deepEqual(await work(), [4, 4, 0], "what an illness took is nobody's debt");
});

test("a figure wanted by a day says when it comes at this speed", async () => {
  const { store } = await fakeStore();
  await save(store, { labels: [{ kind: "measure", name: "tour de taille", unit: "cm", daily: "mean" }], moments: rising("tour de taille", [90, 89.1, 88.2, 87.3, 86.4]) });
  const said = async (value: number, by: string | null) => {
    await save(store, { targets: [{ measure: "tour de taille", value, by }] });
    return (await essential(store)).match(/tour de taille going[^)]*\)/)?.[0];
  };
  assert.match((await said(80, null))!, /; 80 wanted, at this speed around \w+, \d+ February 2027\)/);
  assert.match((await said(80, "2027-01-10"))!, /wanted by Sunday, 10 January 2027, at this speed around .*, 7 weeks too late\)/);
  assert.match(await essential(store), /SLOW\. They get closer, but after the day they want/);
  assert.match((await said(80, "2027-06-01"))!, /in time\)/);
  assert.match((await said(95, "2027-06-01"))!, /going the wrong way .*at this speed never\)/);
  await save(store, { goals: [{ title: "Plus sec", told_by: [{ measure: "tour de taille", value: 80, by: "2027-01-10" }] }] });
  assert.match(await essential(store), /SLOW for their first goal, "Plus sec"/);
  await save(store, { goals: [{ title: "Plus sec", told_by: [{ measure: "tour de taille", value: 80, by: "2027-06-01" }] }] });
  assert.match(await essential(store), /FORWARD for their first goal, "Plus sec"\. Keep the plan/);
});
