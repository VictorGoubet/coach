import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK_LIMIT, essential, more, turn } from "../src/server/context.ts";
import { addDays } from "../src/server/time.ts";
import { fakeStore } from "./helpers.ts";

const run = (start: string) => ({ title: "Course 10 km", type: "course", start, silence: "done" as const, content: "Allure facile" });
const constraints = { kind: "contraintes", title: "Contraintes", body: "Volume fixe : 3 × 10 km et 2 × 1 h.", load: "always" as const };

test("a first start asks for the setup and knows the date", async () => {
  const text = await essential((await fakeStore()).store);
  assert.match(text, /jeudi 24 décembre 2026, il est 10:00/);
  assert.match(text, /PREMIER DÉMARRAGE/);
});

test("today, tomorrow and the constraints are there", async () => {
  const { store } = await fakeStore();
  await store.save({ person: { name: "Alex" }, documents: [constraints], planned: [run("2026-12-24"), { ...run("2026-12-25"), title: "Muscu B" }, run("2027-01-02")] });
  const text = await essential(store);
  assert.match(text, /Contexte du coach de Alex/);
  assert.match(text, /## Aujourd'hui\n- \[prévu 1\].*Course 10 km \(prévue\)\nAllure facile/);
  assert.match(text, /## Demain\n- \[prévu 2\].*Muscu B/);
  assert.match(text, /Volume fixe : 3 × 10 km/);
  assert.doesNotMatch(text, /PREMIER DÉMARRAGE|programme s'arrête/);
});

test("a programme about to run out and a review due are announced", async () => {
  const { store } = await fakeStore();
  await store.save({
    documents: [constraints, { kind: "stratégie", title: "Moins de volume jambes", body: "…", load: "session", review_on: "2026-12-20" }],
    planned: [run("2026-12-27")],
  });
  const text = await essential(store);
  assert.match(text, /programme s'arrête le dimanche 27 décembre/);
  assert.match(text, /Bilan à faire : « Moins de volume jambes »/);
});

test("a far-off race does not hide that the programme runs out", async () => {
  const { store } = await fakeStore();
  await store.save({ documents: [constraints], planned: [run("2026-12-25"), run("2027-04-11")] });
  assert.match(await essential(store), /programme s'arrête le vendredi 25 décembre/);
  await store.save({ planned: [run("2027-01-02")] });
  assert.doesNotMatch(await essential(store), /programme s'arrête/);
});

test("a long silence is noticed when starting and when a conversation resumes", async () => {
  const { store, say, on } = await fakeStore();
  await store.save({ documents: [constraints] });
  await say("à demain");
  on("2026-12-31");
  assert.doesNotMatch(await essential(store), /Rien dit depuis/);
  on("2027-01-14");
  assert.match(await essential(store), /Rien dit depuis 21 jours/);
  const id = await say("me revoilà");
  assert.match(await turn(store, { id, at: (await store.now()).toISOString() }), /Rien dit depuis 21 jours/);
  assert.doesNotMatch(await essential(store), /Rien dit depuis/);
});

test("five years of data still fit in a hook, with the essentials", async () => {
  const { store, say } = await fakeStore();
  const long = "Phrase assez longue sur la façon dont se passe l'entraînement. ".repeat(80);
  await store.save({
    documents: [
      constraints,
      { kind: "objectif", title: "Objectif", body: long, load: "always" },
      ...Array.from({ length: 12 }, (_, i) => ({ kind: "stratégie", title: `Stratégie ${i}`, body: long, load: "always" as const })),
      ...Array.from({ length: 60 }, (_, i) => ({ kind: "résumé", title: `Mois ${i}`, body: long, load: (i < 20 ? "session" : "search") as "session" })),
    ],
    measures: Array.from({ length: 200 }, (_, i) => ({ name: "charge", subject: `exercice numéro ${i}`, unit: "kg", daily: "max" as const })),
  });
  const planned = Array.from({ length: 1860 }, (_, i) => ({ ...run(addDays("2021-12-25", i)), content: long }));
  await store.save({ planned });
  for (let i = 0; i < 1800; i += 100)
    await store.save({
      entries: Array.from({ length: 100 }, (_, j) => ({ type: "repas", title: "Repas", day: addDays("2021-12-25", i + j), text: long })),
    });
  for (let i = 0; i < 40; i++) await say(long);

  const started = performance.now();
  const text = await essential(store);
  assert.ok(performance.now() - started < 1000, "context must stay fast");
  assert.ok(text.length <= HOOK_LIMIT, `${text.length} characters`);
  assert.match(text, /Volume fixe : 3 × 10 km et 2 × 1 h\./);
  assert.match(text, /## Aujourd'hui\n- \[prévu/);
  assert.match(text, /## Demain\n- \[prévu/);
  assert.match(text, /suite : show document 2/);
  assert.match(text, /context avec more/);
  for (const limit of [HOOK_LIMIT, 25_000]) assert.ok((await more(store, limit)).length <= limit);
});
