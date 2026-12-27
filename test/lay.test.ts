import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/server/http/api.ts";
import type { SaveInput } from "../src/server/memory/grammar.ts";
import { save } from "../src/server/memory/save.ts";
import { lay, layToday } from "../src/server/training/lay.ts";
import { PASSWORD, TOKEN, fakeStore } from "./helpers.ts";

type Answer = { save: number; moments: number[]; notes: number[]; planned_changed: number[] } & Record<string, unknown>;

/** A program decided on Monday 4 January 2027. */
async function decided(routines: SaveInput["routines"], { day = "2027-01-04", ...more }: { day?: string } & SaveInput = {}) {
  const world = await fakeStore();
  const { store } = world;
  world.on(day);
  const write = async (input: SaveInput) => (await save(store, input)) as Answer;
  await write({ person: { language: "fr", timezone: "Europe/Paris" }, ...(routines ? { routines } : {}), ...more });
  const rows = () => store.db.all<{ id: number; title: string; from: string; to: string; status: string }>(
    `SELECT m.id, coalesce(m.title, r.title) AS title, m.start_day AS "from", m.end_day AS "to", m.status FROM moment m LEFT JOIN routine r ON r.id = m.routine WHERE m.planned ORDER BY m.start_day, m.end_day, m.id`,
  );
  /** Each session, by its day in January. */
  const days = async () => (await rows()).map((r) => `${r.title} ${r.from.slice(8)}${r.to === r.from ? "" : `-${r.to.slice(8)}`}${r.status === "planned" ? "" : ` ${r.status}`}`);
  const at = async (title: string, day: string) => (await rows()).find((r) => r.title === title && r.from.endsWith(day))!.id;
  const laid = async () => Object.values(await lay(store)).flat().length;
  return { ...world, write, rows, days, at, laid };
}
const HAUT = { title: "Haut", activity: "musculation", days: [1, 4], figures: { durée: 60 } };

test("The program lays itself on this week and the next, on its days or as many times as agreed", async () => {
  const { days, store, laid } = await decided([HAUT, { title: "Footing", activity: "course à pied", times: 2, optional: true }]);
  assert.deepEqual(await days(), ["Haut 04", "Footing 04-10", "Footing 04-10", "Haut 07", "Haut 11", "Footing 11-17", "Footing 11-17", "Haut 14"]);
  assert.equal(await laid(), 0, "a second time changes nothing");
  assert.ok((await store.planned("2027-01-04", "2027-01-17")).every((p) => p.laid));
  assert.deepEqual((await store.planned("2027-01-04", "2027-01-04")).map((p) => [p.title, p.optional, p.duration]), [["Haut", false, "1 h"], ["Footing", true, null], ["Footing", true, null]]);
});

test("Nothing before the day it was decided, and a week begun only holds its share", async () => {
  const { days } = await decided([{ ...HAUT, days: [1, 3, 5] }, { title: "Footing", activity: "course à pied", times: 3 }], { day: "2027-01-07" });
  assert.deepEqual(await days(), ["Footing 04-10", "Footing 04-10", "Haut 08", "Haut 11", "Footing 11-17", "Footing 11-17", "Footing 11-17", "Haut 13", "Haut 15"]);
});

test("One week out of two, and by hand when nothing says which weeks", async () => {
  const { days } = await decided([{ title: "Longue", activity: "vélo", days: [6], every: 2, first: "2027-01-11" }, { title: "Bloc A", activity: "musculation", days: [2], group: "Semaine A" }]);
  assert.deepEqual(await days(), ["Longue 16"]);
});

test("The dates of the program hold it, and what has started is filled day after day", async () => {
  const { days, on, write, laid } = await decided([HAUT], { notes: [{ topic: "program", title: "Force", text: "", from: "2027-01-07", to: "2027-01-18" }] });
  assert.deepEqual(await days(), ["Haut 07", "Haut 11", "Haut 14"]);
  on("2027-01-11");
  assert.equal(await laid(), 1);
  assert.deepEqual((await days()).slice(3), ["Haut 18"]);
  await write({ notes: [{ topic: "program", title: "Force", to: "2027-01-12" }] });
  assert.deepEqual(await days(), ["Haut 07", "Haut 11"]);
});

test("A new week begins at midnight where the person lives, and a week without the application stays empty", async () => {
  const { days, on, store, laid } = await decided([HAUT]);
  on("2027-01-10", "22:30");
  assert.equal(await laid(), 0);
  on("2027-01-10", "23:30");
  assert.equal(await laid(), 2);
  assert.deepEqual((await days()).slice(4), ["Haut 18", "Haut 21"]);
  on("2027-02-03");
  await layToday(store);
  assert.deepEqual((await days()).slice(6), ["Haut 04", "Haut 08", "Haut 11"], "neither the weeks before, nor the Monday that is over");
});

test("What someone moved, cancelled or did keeps its place", async () => {
  const { days, at, write, laid } = await decided([HAUT]);
  await write({ moments: [{ id: await at("Haut", "07"), day: "2027-01-08" }, { id: await at("Haut", "11"), status: "cancelled", why: "Voyage" }, { id: await at("Haut", "14"), day: "2027-01-19" }] });
  assert.equal(await laid(), 0, "moved to another week, it leaves no hole behind");
  assert.deepEqual(await days(), ["Haut 04", "Haut 08", "Haut 11 cancelled", "Haut 19"]);
  await write({ routines: [{ title: "Haut", days: [2, 5], why: "Le lundi ne va plus." }] });
  assert.deepEqual(await days(), ["Haut 05", "Haut 08", "Haut 11 cancelled", "Haut 19"]);
});

test("The program changes: the places nobody touched follow it, those behind stay", async () => {
  const { days, on, store, write, rows } = await decided([HAUT, { title: "Footing", activity: "course à pied", days: [6] }]);
  on("2027-01-06");
  const before = await rows();
  const said = await write({ routines: [{ title: "Haut", activity: "crossfit", days: [5], why: "Une seule fois." }] });
  assert.deepEqual(await days(), ["Haut 04", "Haut 08", "Footing 09", "Haut 15", "Footing 16"]);
  assert.deepEqual(said.planned_changed, [before[1], before[4]].map((r) => r!.id), "the same moments, moved");
  assert.deepEqual((await store.planned("2027-01-04", "2027-01-17")).map((p) => p.type), ["musculation", "crossfit", "course à pied", "crossfit", "course à pied"]);
  await write({ routines: [{ title: "Footing", ended: true, why: "Genou." }] });
  assert.deepEqual(await days(), ["Haut 04", "Haut 08", "Haut 15"]);
});

test("Undoing a change of the program puts its week back", async () => {
  const { days, on, write } = await decided([HAUT]);
  on("2027-01-05");
  const first = await days();
  const { save: id } = await write({ routines: [{ title: "Haut", days: [3], why: "Test." }] });
  assert.deepEqual(await days(), ["Haut 04", "Haut 06", "Haut 13"]);
  await write({ undo: id });
  assert.deepEqual(await days(), first);
});

test("Undoing what was said of a session lets it follow the program again", async () => {
  const { days, at, write } = await decided([HAUT]);
  const { save: id } = await write({ moments: [{ id: await at("Haut", "14"), day: "2027-01-15" }] });
  await write({ undo: id });
  await write({ routines: [{ title: "Haut", days: [1, 3], why: "Mercredi." }] });
  assert.deepEqual(await days(), ["Haut 04", "Haut 06", "Haut 11", "Haut 13"]);
});

test("Said by its name, a session takes a free place of its week. Another title takes its place, an extra one has none", async () => {
  const { days, write } = await decided([HAUT]);
  await write({ moments: [{ routine: "Haut", day: "2027-01-06", status: "planned" }] });
  assert.deepEqual((await days()).slice(0, 2), ["Haut 04", "Haut 06"]);
  await write({ moments: [{ routine: "Haut", title: "Escalade", activity: "escalade", day: "2027-01-12" }] });
  assert.deepEqual((await days()).slice(2), ["Escalade 12", "Haut 14"]);
  await write({ moments: [{ activity: "natation", title: "Piscine", day: "2027-01-13" }] });
  assert.deepEqual((await days()).slice(2), ["Escalade 12", "Piscine 13", "Haut 14"]);
  await write({ moments: [{ routine: "haut", day: "2027-01-12" }, { routine: "haut", day: "2027-01-16" }] });
  assert.deepEqual((await days()).slice(2), ["Escalade 12", "Haut 12", "Piscine 13", "Haut 16"], "the free place first, then one more");
});

test("Free within the week, a session took place the day they say so, or the day they give", async () => {
  const { store, on, write, rows } = await decided([{ title: "Renfo", activity: "musculation", times: 2, figures: { durée: 15 } }]);
  const [first, second] = (await rows()).map((r) => r.id);
  on("2027-01-07");
  await write({ moments: [{ id: first!, status: "done" }, { id: second!, day: "2027-01-05", status: "done" }] });
  const done = async () => (await store.moments("m.id IN (?, ?) ORDER BY m.id", first!, second!)).map((m) => [m.start_day, m.end_day, m.on_day]);
  assert.deepEqual(await done(), [["2027-01-04", "2027-01-10", "2027-01-07"], ["2027-01-04", "2027-01-10", "2027-01-05"]]);
  on("2027-01-09");
  await write({ moments: [{ id: first!, text: "Facile." }] });
  assert.equal((await done())[0]![2], "2027-01-07", "saying more of it later keeps its day");
});

test("Told apart, then said to be one of the program: it takes its place, and undoing gives it back", async () => {
  const { days, on, write, at, laid, rows } = await decided([HAUT]);
  on("2027-01-05");
  const { moments: [alone] } = await write({ moments: [{ activity: "musculation", title: "Muscu", figures: { durée: 45 } }] });
  const before = await days();
  const said = await write({ moments: [{ id: alone!, routine: "Haut" }] });
  assert.deepEqual([(await days()).slice(0, 2), (await rows())[0]!.id === alone || (await rows())[1]!.id === alone], [["Muscu 05 done", "Haut 07"], true]);
  assert.equal(await laid(), 0);
  await write({ undo: said.save });
  assert.deepEqual(await days(), before);
  await write({ moments: [{ id: alone!, absorb: [await at("Haut", "07")] }] });
  assert.deepEqual((await days()).slice(0, 3), ["Haut 04", "Muscu 05 done", "Haut 11"]);
});

test("Taken away, a session of the program leaves its week for good", async () => {
  const { days, write, at, laid } = await decided([HAUT]);
  const { save: id } = await write({ moments: [{ id: await at("Haut", "07"), remove: true }] });
  assert.equal(await laid(), 0);
  assert.deepEqual((await days()).slice(0, 2), ["Haut 04", "Haut 07 cancelled"]);
  await write({ undo: id });
  assert.deepEqual((await days()).slice(0, 2), ["Haut 04", "Haut 07"]);
});

test("The first request of the day lays what is missing, whatever it asks", async () => {
  const { on, database, clock, days } = await decided([HAUT]);
  const app = createApp(database, { token: TOKEN, password: PASSWORD }, { clock: () => clock.now });
  on("2027-01-12");
  const { items } = await (await app.request("/api/week", { headers: { Authorization: `Bearer ${TOKEN}` } })).json() as { items: { title: string; start: string }[] };
  assert.deepEqual(items.map((x) => x.start), ["2027-01-11", "2027-01-14"]);
  assert.deepEqual((await days()).slice(4), ["Haut 18", "Haut 21"]);
});

test("Undoing the program takes away its places, and leaves what was done with its name", async () => {
  const { days, on, write, rows } = await decided([]);
  const made = await write({ routines: [HAUT] });
  assert.equal((await days()).length, 4);
  await write({ moments: [{ routine: "Haut", text: "Bien." }] });
  await write({ undo: made.save });
  on("2027-01-12");
  assert.deepEqual((await rows()).map((r) => [r.title, r.status]), [["Haut", "done"]]);
});

test("Undoing a change of the program leaves a session done since to the one of before", async () => {
  const { store, on, write } = await decided([HAUT]);
  on("2027-01-05");
  const changed = await write({ routines: [{ title: "Haut", figures: { durée: 45 }, why: "Plus court." }] });
  on("2027-01-07");
  await write({ moments: [{ routine: "Haut", text: "Bien." }] });
  await write({ undo: changed.save });
  assert.deepEqual((await store.planned("2027-01-07", "2027-01-07")).map((p) => [p.title, p.state, p.agreed?.duration]), [["Haut", "done", "1 h"]]);
});

test("Told the day the program is made, a session is not expected again", async () => {
  const { days, write } = await decided([], { moments: [{ activity: "musculation", title: "Haut", figures: { durée: 60 } }] });
  await write({ routines: [HAUT, { title: "Footing", activity: "course à pied", days: [1] }] });
  assert.deepEqual(await days(), ["Footing 04", "Haut 07", "Haut 11", "Footing 11", "Haut 14"]);
});

test("`later_only` leaves the sessions already laid as they are", async () => {
  const { store, on, write } = await decided([{ ...HAUT, steps: [{ name: "développé couché", sets: 4, reps: 8, load: 60 }] }]);
  on("2027-01-05");
  const said = await write({ routines: [{ title: "Haut", steps: { "développé couché": { load: 65 } }, later_only: true, why: "Tu passes 60 sans forcer." }] });
  const loads = async (from: string, to: string) => (await store.planned(from, to)).map((p) => p.exercises[0]!.load);
  assert.deepEqual([said.planned_changed, await loads("2027-01-04", "2027-01-17")], [[], [60, 60, 60, 60]]);
  on("2027-01-12");
  await layToday(store);
  assert.deepEqual(await loads("2027-01-18", "2027-01-24"), [65, 65]);
});
