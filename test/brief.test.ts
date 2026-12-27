import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { statsSchema } from "../src/server/data/schemas.ts";
import { type SaveInput, parseSave } from "../src/server/memory/grammar.ts";
import { save } from "../src/server/memory/save.ts";
import { fakeStore } from "./helpers.ts";

const BRIEF = readFileSync(new URL("../COACH.md", import.meta.url), "utf8");
/** The examples set apart in the brief, as they would be sent. */
const examples = [...BRIEF.matchAll(/(?:^ {4,}\S.*\n)+/gm)].map(([block]) => block.trim()).filter((x) => /^("|save\(|stats\()/.test(x));
const sent = (example: string) => JSON.parse(/^\w+\(([^]*)\)$/.exec(example)?.[1] ?? `{${example}}`);

test("Every example of the brief is written the way the tools take it", () => {
  assert.ok(examples.length >= 10, `${examples.length} examples found`);
  for (const example of examples) assert.doesNotThrow(() => (example.startsWith("stats(") ? statsSchema.parse(sent(example)) : parseSave(sent(example))), example);
});

/** One of them, on the moments given. */
const example = (words: string, ...ids: number[]): SaveInput => {
  const { messages: _messages, ...rest } = sent(examples.find((x) => x.includes(words))!);
  for (const m of rest.moments ?? []) if (m.id) m.id = ids.shift();
  return rest;
};

test("The examples of the brief follow one another in the life of one person", async () => {
  const { store, on } = await fakeStore();
  on("2027-01-04");
  const write = async (input: SaveInput) => (await save(store, input)) as { moments: number[]; choices: Record<number, number[]>; noted_as_planned: { exercises: string[] }[] };
  await write({ person: { language: "fr" }, labels: [{ kind: "measure", name: "blocs réussis", unit: "", daily: "sum" }] });
  await write(example("Bloc en salle"));
  await write(example("Footing facile"));
  const week = () => store.planned("2027-01-04", "2027-01-10");
  const [monday, free] = (await week()).map((p) => p.id);
  assert.deepEqual((await week()).map((p) => p.title), ["Haut du corps", "Footing facile"]);
  await write(example('"fentes"', monday!));
  assert.deepEqual((await week())[0]!.exercises.map((e) => [e.name, e.load]), [["tractions", undefined], ["développé couché", 65], ["fentes", 16]]);
  const { noted_as_planned: noted } = await write({ moments: [{ routine: "Haut du corps", as_planned: true }] });
  assert.equal(noted[0]!.exercises.length, 3);
  await assert.rejects(write(example('"as_planned"', monday!)), /hip thrust/);
  const { choices } = await write(example("tu peux parler", free!));
  await write({ moments: [{ id: choices[free!]![1]!, choose: true }] });
  assert.equal((await week())[1]!.state, "cancelled");
  for (const words of ["Vacances", "Silhouette plus sèche", '"dénivelé"', '"topic": "morning"']) await write(example(words));
  assert.deepEqual([(await store.events()).length, (await store.person()).goals.length, [...(await store.layouts()).keys()]], [3, 4, ["course a pied"]]);
});
