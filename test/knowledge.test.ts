import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { more } from "../src/server/coach/context.ts";
import { save } from "../src/server/memory/save.ts";
import { signals } from "../src/server/progress/signals.ts";
import { saveActivities } from "../src/server/sources/watch.ts";
import { FIGURES } from "../src/server/training/names.ts";
import { fakeStore } from "./helpers.ts";

const HOME = new URL("../knowledge/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, HOME), "utf8");
const FILES = readdirSync(HOME).filter((f) => f.endsWith(".md"));
const THEMES = FILES.filter((f) => !["README.md", "playbook.md"].includes(f));

test("every finding has a certainty, a dose, limits and a paper to check", () => {
  for (const file of THEMES) {
    assert.ok(read("README.md").includes(`(${file})`), file);
    for (const entry of read(file).split(/^## /m).slice(1))
      for (const part of [/\*\*Certainty: (strong|moderate|weak)\.\*\*/, /\*\*Do:\*\* \S/, /\*\*For whom:\*\* \S/, /\*\*Careful:\*\* \S/, /pubmed\.ncbi\.nlm\.nih\.gov\/\d+\//])
        assert.match(entry, part, `${file}: ${entry.split("\n")[0]}`);
  }
});

test("the playbook only points to findings that exist", () => {
  const known = new Set(THEMES.flatMap((f) => [...read(f).matchAll(/^## (.+)$/gm)].map((m) => `${f.replace(".md", "")}#${m[1]}`)));
  const used = [...read("playbook.md").matchAll(/`([a-z]+#[a-z0-9-]+)`/g)].map((m) => m[1]!);
  assert.ok(used.length > 30);
  assert.deepEqual(used.filter((u) => !known.has(u)), []);
});

test("the figures to compare with it are worked out, not guessed", async () => {
  const { store } = await fakeStore();
  assert.deepEqual(await signals(store), []);
  await save(store, {
    labels: [
      { kind: "measure", name: "charge", unit: "kg", daily: "max" },
      { kind: "measure", name: "répétitions", unit: "", daily: "sum" },
      { kind: "measure", name: "distance", unit: "km", daily: "sum" },
      { kind: "exercise", name: "développé couché", in: { muscle: ["pectoraux", "triceps"] } },
    ],
    moments: [
      { activity: "musculation", title: "Haut", day: "2026-12-21", of: { "développé couché": Array(3).fill({ charge: 60, répétitions: 12 }) } },
      { activity: "course à pied", title: "Sortie", day: "2026-11-10", figures: { distance: 30 } },
      { activity: "course à pied", title: "Sortie", day: "2026-12-05", figures: { distance: 14 } },
      { activity: "course à pied", title: "Sortie", day: "2026-12-20", figures: { distance: 10 } },
    ],
    notes: [{ topic: "program", title: "Force", text: "" }],
    routines: [
      { title: "Haut", activity: "musculation", days: [1, 4], steps: [{ name: "développé couché", sets: [3, 5], reps: [8, 12], load: 60 }, { name: "machine inconnue", sets: 3 }] },
      { title: "Bonus", activity: "musculation", optional: true, steps: [{ name: "développé couché", sets: 10 }] },
    ],
  });
  await saveActivities(store, "garmin", [{ id: "1", kind: "strength_training", name: "", day: "2026-12-15", text: "gym", values: [{ ...FIGURES.muscle, subject: "muscle_chest", value: 12 }] }], false);
  const [done, planned, ready, longest] = await signals(store);
  assert.match(done!, /over 2 weeks.*pectoraux 6/);
  assert.match(planned!, /pectoraux 8, triceps 4; 6 of exercises whose muscle is unknown/);
  assert.match(ready!, /développé couché \(12 at 60 kg on 2026-12-21\)/);
  assert.match(longest!, /course à pied 14 km \(2026-12-05\)/);
  assert.match(await more(store), /Figures to compare with knowledge/);
});

test("the energy of a day follows the weight and the sessions, and is left out when the body is", async () => {
  const { store } = await fakeStore();
  await save(store, {
    person: { born: "1996-01-10", sex: "male", height: 180 },
    labels: [{ kind: "measure", name: "poids", unit: "kg", daily: "mean" }, { kind: "measure", name: "énergie en séance", unit: "kcal", daily: "sum" }],
    moments: [
      { log: "mesures", title: "Pesée", figures: { poids: 80 } },
      { log: "course à pied", title: "Sortie", day: "2026-12-20", figures: { "énergie en séance": 2800 } },
    ],
  });
  const burned = async () => (await signals(store)).find((x) => x.startsWith("Energy"));
  assert.match((await burned())!, /about 1780 at rest, so without sport 23\d0 to 2670 mostly seated, 2670 to 3200 mostly on their feet\. .*at most 100 a day/);
  await save(store, { person: { body: false } });
  assert.equal(await burned(), undefined);
});

test("what the coach looked up is kept, and listed so that it is not looked up twice", async () => {
  const { store } = await fakeStore();
  await save(store, { notes: [{ topic: "research", title: "Is cold water useful after climbing?", text: "Probably not for strength.", recall: "search" }] });
  assert.match(await more(store), /What you researched[^#]*Is cold water useful after climbing\?/);
  assert.equal((await store.search({ query: "cold water", limit: 5 }))[0]!.kind, "note");
});
