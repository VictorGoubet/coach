import assert from "node:assert/strict";
import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";
import { beforeEach, test } from "node:test";
import { essential } from "../src/server/coach/context.ts";
import { createApp } from "../src/server/http/api.ts";
import { forget } from "../src/server/memory/forget.ts";
import { save } from "../src/server/memory/save.ts";
import { show } from "../src/server/memory/show.ts";
import { direction, describeDirection } from "../src/server/progress/direction.ts";
import { evolution } from "../src/server/progress/evolution.ts";
import { stats } from "../src/server/progress/stats.ts";
import { encrypt } from "../src/server/reminders/push.ts";
import { setsOf } from "../src/server/sources/fit.ts";
import { addDays } from "../src/server/time.ts";
import { allCards } from "../src/server/training/cards.ts";
import { program } from "../src/server/training/program.ts";
import { PASSWORD, TOKEN, fakeStore } from "./helpers.ts";

let t: Awaited<ReturnType<typeof fakeStore>>;
beforeEach(async () => (t = await fakeStore()));
const TODAY = "2026-12-24";
const cards = async () => (await allCards(t.store, [])) as { name: string; record: { load: number } | null; picture: string | null }[];
const from64 = (text: string) => Buffer.from(text, "base64url");

test("a load nobody checked, or that nothing comes near, is neither a record nor a proof of strength", async () => {
  const lift = (day: string, value: number) => ({ type: "musculation", title: "Muscu", day, measures: [{ name: "charge", subject: "squat", value, group: 1 }, { name: "charge", subject: "curl", value: 12, group: 2 }] });
  await save(t.store, {
    measures: [{ name: "charge", unit: "kg", daily: "max", subject: "squat" }, { name: "charge", unit: "kg", daily: "max", subject: "curl" }],
    entries: [lift("2026-11-20", 60), lift("2026-11-27", 62), lift("2026-12-04", 180), lift("2026-12-11", 65), lift("2026-12-18", 67)],
    program: { title: "Force", why: "Début", sessions: [{ title: "Muscu", exercises: [{ name: "squat" }] }] },
  });
  const card = async () => (await cards()).find((c) => c.name === "squat")!;
  assert.equal((await card()).record?.load, 67);
  await t.store.db.all("UPDATE measure_value SET guessed = true");
  assert.equal((await card()).record, null);
  const found = (await direction(t.store))!;
  assert.equal(found.verdict, "unsure");
  assert.ok(!found.results.length && found.unsure.includes("squat"));
  assert.match(describeDirection(found).toString(), /Not enough sure figures for .*squat/);
});

test("a dish fills the day, portion by portion, as a range", async () => {
  await save(t.store, {
    measures: [{ name: "calories", unit: "kcal", daily: "sum", domain: "nutrition" }, { name: "protéines", unit: "g", daily: "sum", domain: "nutrition" }],
    dishes: [
      { name: "Curry de pois chiches", also: ["curry"], portion: "une assiette", measures: [{ name: "calories", value: 600, low: 500, high: 700 }, { name: "protéines", value: 25, low: 20, high: 30 }] },
      { name: "yaourt", measures: [{ name: "calories", value: 100 }] },
    ],
    entries: [{ type: "repas", title: "Déjeuner", dishes: [{ name: "curry", portions: 1.5 }, { name: "Yaourt" }], measures: [{ name: "protéines", value: 40 }] }],
  });
  const calories = await stats(t.store, { name: "calories", agg: "sum" });
  assert.deepEqual([calories.value, calories.low, calories.high, calories.estimated], [1000, 850, 1150, true]);
  assert.equal((await stats(t.store, { name: "protéines", agg: "sum" })).value, 40, "what they said wins");
  await assert.rejects(save(t.store, { entries: [{ type: "repas", title: "x", dishes: [{ name: "pizza" }] }] }), /Curry de pois chiches/);
  await save(t.store, { dishes: [{ name: "curry", rename: "curry maison", note: "Lait de coco léger" }, { name: "yaourt", remove: true }] });
  const { dishes } = await import("../src/server/memory/dishes.ts");
  assert.deepEqual((await dishes(t.store)).map((d) => [d.name, d.portion, d.measures?.length]), [["curry maison", "une assiette", 2]]);
  const [measure] = (await t.store.measures()).filter((m) => m.name === "calories");
  await forget(t.store, { measures: [measure!.id] });
  assert.deepEqual((await dishes(t.store))[0]!.measures!.map((m) => m.name), ["protéines"]);
});

test("a pain keeps one level a day, with its place and side", async () => {
  const saved = await save(t.store, { events: [{ title: "Mollet douloureux", start: "2026-12-20", end: null, effect: "adapt", pain: { place: "mollet", side: "right", level: 6, day: "2026-12-20" } }] });
  const id = t.ids(saved, "events")[0]!;
  await save(t.store, { events: [{ id, pain: { level: 4 } }] });
  await save(t.store, { events: [{ id, pain: { level: 3 } }] });
  assert.deepEqual((await t.store.events())[0]!.pain, { place: "mollet", side: "right", levels: [{ day: "2026-12-20", level: 6 }, { day: TODAY, level: 3 }] });
  assert.match(await essential(t.store), /Hurts: mollet, right side, out of 10: 6 on .*3 on /);
  await assert.rejects(save(t.store, { events: [{ title: "Mal", effect: "none", pain: { level: 3 } }] }), /where it hurts/);
});

test("a session that depends on something is counted as nothing until it is known which one it was", async () => {
  await save(t.store, { measures: [{ name: "distance", unit: "km", daily: "sum" }] });
  const saved = await save(t.store, { planned: [{ title: "Footing", type: "course", start: "2026-12-23", silence: "done", choices: [
    { if: "le mollet va bien", title: "10 km", measures: [{ name: "distance", value: 10 }] },
    { if: "il tire un peu", title: "5 km", content: "Doucement", measures: [{ name: "distance", value: 5 }] },
    { if: "il fait mal", title: "Repos", rest: true },
  ] }] });
  const id = t.ids(saved, "planned")[0]!;
  const one = async () => (await t.store.planned("2026-12-23", "2026-12-23"))[0]!;
  assert.equal((await one()).state, "unknown");
  assert.match(await essential(t.store), /depends on: 1, if le mollet va bien/);
  await save(t.store, { planned: [{ id, choose: 2 }] });
  assert.deepEqual([(await one()).state, (await one()).content, (await one()).chosen, (await one()).measures[0]!.value], ["supposed", "Doucement", 2, 5]);
  await save(t.store, { planned: [{ id, choose: 3 }] });
  assert.deepEqual([(await one()).state, (await one()).why], ["cancelled", "il fait mal"]);
  await save(t.store, { planned: [{ id, choose: 1 }] });
  assert.deepEqual([(await one()).state, (await one()).why, (await one()).measures[0]!.value], ["supposed", "", 10]);
  await assert.rejects(save(t.store, { planned: [{ id, choose: 4 }] }), /3 choices/);
});

test("one session of the program changes alone, and those to come follow", async () => {
  await save(t.store, { program: { title: "P", why: "Début", sessions: [{ title: "Haut", days: [1], duration: "1 h", exercises: [{ name: "tractions", sets: 4 }] }, { title: "Footing", days: [3] }] }, planned: [{ title: "Haut", type: "musculation", start: "2026-12-28", silence: "done", repeat_weeks: 2 }] });
  const saved = await save(t.store, { adjust: [{ session: "Haut", set: { days: [2], duration: "45 min", aim: "Garder la force", title: "Haut du corps" }, why: "Le lundi ne passe plus" }] });
  const sessions = (await program(t.store))!.sessions!;
  assert.deepEqual(sessions.map((s) => [s.title, s.days, s.duration, s.exercises?.length]), [["Haut du corps", [2], "45 min", 1], ["Footing", [3], undefined, undefined]]);
  assert.deepEqual((await t.store.planned("2026-12-28", "2027-01-10")).map((p) => [p.title, p.start]), [["Haut du corps", "2026-12-29"], ["Haut du corps", "2027-01-05"]]);
  assert.equal((saved.planned_changed as number[]).length, 2);
  await assert.rejects(save(t.store, { adjust: [{ session: "Footing", set: { title: "Haut du corps" }, why: "x" }] }), /already called/);
});

test("one passage of a document changes, only when it is found once", async () => {
  const id = t.ids(await save(t.store, { documents: [{ kind: "goal", title: "But", body: "Courir 10 km. Dormir mieux. Courir 5 km.", load: "always" }] }), "documents")[0]!;
  const read_version = (await show(t.store, "document", id)).version as number | undefined;
  const change = (old: string, next: string) => save(t.store, { documents: [{ id, replace: [{ old, new: next }], ...(read_version ? { read_version } : {}) }] });
  await assert.rejects(change("Courir", "Nager"), /is there 2 times/);
  await assert.rejects(change("Voler", "Nager"), /is there 0 times/);
  await change("10 km", "$& 12 km");
  assert.equal((await t.store.documents()).find((d) => d.id === id)!.body, "Courir $& 12 km. Dormir mieux. Courir 5 km.");
});

test("an event without an end names only the sessions of the next days", async () => {
  await save(t.store, { planned: Array.from({ length: 24 }, (_, i) => ({ title: `Séance ${i}`, type: "sport", start: addDays(TODAY, i), silence: "done" as const })) });
  const saved = await save(t.store, { events: [{ title: "Mollet", start: "2026-12-10", end: null, effect: "adapt" }] });
  assert.equal((saved.sessions_during as object[]).length, 10);
});

test("the coach reads what was said of the item, the page keeps every word", async () => {
  const run = await t.say(`${"Rien de particulier au bureau aujourd'hui. ".repeat(12)}Le footing de ce matin était dur, mollet sensible. ${"Et sinon on part en vacances bientôt. ".repeat(8)}`);
  const other = await t.say("Tu peux me rappeler mon menu de la semaine ?");
  const id = t.ids(await save(t.store, { messages: [run, other], entries: [{ type: "course", title: "Footing", text: "Mollet sensible" }] }), "entries")[0]!;
  const brief = await show(t.store, "entry", id, true) as { said: { id: number; text: string }[]; other_messages: number[] };
  assert.deepEqual([brief.said.map((m) => m.text), brief.other_messages], [["Le footing de ce matin était dur, mollet sensible."], [other]]);
  assert.equal(((await show(t.store, "entry", id)).said as object[]).length, 2);
});

test("the picture chosen for an exercise is named", async () => {
  const saved = await save(t.store, { exercise_cards: [{ name: "rowing", picture: "dumbbell incline row" }] });
  const { rowing } = saved.pictures_chosen as Record<string, string>;
  assert.match(rowing!, /row/i);
  assert.equal(saved.pictures_not_found, undefined);
  assert.equal((await cards()).find((c) => c.name === "rowing")!.picture, rowing);
});

test("planned and done are counted week by week, leaving out what was on hold", async () => {
  const session = (start: string, said: "confirmed" | "not_done" | "cancelled" | null = null) => ({ title: "Séance", type: "sport", start, silence: "done" as const, ...(said ? { said } : {}) });
  await save(t.store, {
    planned: [session("2026-12-01"), session("2026-12-03", "not_done"), session("2026-12-08", "cancelled"), session("2026-12-10", "confirmed"), session("2026-12-15"), session("2026-12-17", "cancelled"), session("2026-12-22"), session("2026-12-25")],
    events: [{ title: "Grippe", start: "2026-12-14", end: "2026-12-16", effect: "pause" }],
  });
  assert.deepEqual((await evolution(t.store, { days: "28" })).plan, { by: "week", points: [
    { start: "2026-11-30", planned: 2, done: 1, supposed: 1 },
    { start: "2026-12-07", planned: 1, done: 1, supposed: 0 },
    { start: "2026-12-14", planned: 1, done: 0, supposed: 0 },
    { start: "2026-12-21", planned: 1, done: 1, supposed: 1 },
  ] });
});

test("a notification is encrypted as the standard says", () => {
  const own = createECDH("prime256v1");
  own.setPrivateKey(from64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"));
  const keys = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  assert.equal(
    encrypt("When I grow up, I want to be a watermelon", keys, from64("DGv6ra1nlYgDCS1FRnbzlw"), own).toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("the person is asked how it went once, at the end of the day, on the browsers they chose", async () => {
  const browser = createECDH("prime256v1");
  browser.generateKeys();
  const auth = Buffer.alloc(16, 7);
  const received: string[] = [];
  let gone = false;
  const read = (body: Buffer) => {
    const [salt, server] = [body.subarray(0, 16), body.subarray(21, 86)];
    const derive = (key: Buffer, s: Buffer, info: Buffer | string, n: number) => Buffer.from(hkdfSync("sha256", key, s, info, n));
    const key = derive(browser.computeSecret(server), auth, Buffer.concat([Buffer.from("WebPush: info\0"), browser.getPublicKey(), server]), 32);
    const open = createDecipheriv("aes-128-gcm", derive(key, salt, "Content-Encoding: aes128gcm\0", 16), derive(key, salt, "Content-Encoding: nonce\0", 12));
    open.setAuthTag(body.subarray(-16));
    return Buffer.concat([open.update(body.subarray(86, -16)), open.final()]).subarray(0, -1).toString();
  };
  const fetch = (async (_: string, init: RequestInit) => {
    if (gone) return new Response(null, { status: 410 });
    assert.match(new Headers(init.headers).get("Authorization")!, /^vapid t=[\w-]+\.[\w-]+\.[\w-]{86}, k=[\w-]{87}$/);
    received.push(JSON.parse(read(Buffer.from(init.body as Uint8Array))).body);
    return new Response(null, { status: 201 });
  }) as unknown as typeof globalThis.fetch;
  const app = createApp(t.database, { token: TOKEN, password: PASSWORD }, { clock: () => t.clock.now, sources: { fetch } });
  const login = await app.request("/api/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }) });
  const person = { Cookie: login.headers.get("set-cookie")!.split(";")[0]!, "X-Coach": "1" };
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: browser.getPublicKey("base64url"), auth: auth.toString("base64url") } };
  const post = (headers: Record<string, string>, body: object = subscription) => app.request("/api/notifications", { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ Authorization: `Bearer ${TOKEN}` })).status, 401, "the coach cannot turn them on");
  for (const endpoint of ["http://fcm.googleapis.com/a", "https://10.0.0.1/", "https://fcm.googleapis.com:8443/", "https://a@fcm.googleapis.com/", "https://fcm.googleapis.com.evil.example/", "nothing"])
    assert.equal((await post(person, { ...subscription, endpoint })).status, 400, endpoint);
  assert.equal((await post(person)).status, 200);
  assert.equal(received.length, 1);

  await save(t.store, { events: [
    { title: "Mollet", start: "2026-12-20", end: null, effect: "adapt", ask_on: TODAY, ask: "Comment va ton mollet ?" },
    { title: "Mariage", start: "2026-12-23", effect: "none", ask_on: TODAY },
    { title: "Vieux", start: "2026-12-01", effect: "none", ask_on: "2026-12-10" },
  ] });
  const wake = async () => assert.deepEqual(await (await app.request("/api/remind")).json(), { ok: true });
  await wake();
  assert.equal(received.length, 1, "not in the morning");
  t.on(TODAY, "17:00");
  await Promise.all([wake(), wake()]);
  await wake();
  assert.deepEqual(received.slice(1), ["Comment va ton mollet ?"]);
  t.on("2026-12-25", "17:00");
  await wake();
  assert.match(received[2]!, /^Mariage/);
  t.on("2026-12-26", "17:00");
  await wake();
  assert.equal(received.length, 3, "nothing is asked twice");
  await save(t.store, { events: [{ title: "Voyage", start: "2026-12-26", effect: "none", ask_on: "2026-12-26" }] });
  gone = true;
  await wake();
  assert.deepEqual(await t.store.db.all("SELECT endpoint FROM push_subscription"), []);
});

/** A tiny activity file: one definition of a set, then the sets and the rests. */
function fit(sets: [seconds: number, reps: number, kg: number, active: boolean, category: number][]): Buffer {
  const definition = Buffer.from([0x40, 0, 0, 225, 0, 5, 0, 4, 0x86, 3, 2, 0x84, 4, 2, 0x84, 5, 1, 0x02, 7, 2, 0x84]);
  const rows = sets.map(([seconds, reps, kg, active, category]) => {
    const row = Buffer.alloc(12);
    row.writeUInt32LE(seconds * 1000, 1);
    row.writeUInt16LE(reps, 5);
    row.writeUInt16LE(kg * 16, 7);
    row[9] = active ? 1 : 0;
    row.writeUInt16LE(category, 10);
    return row;
  });
  const body = Buffer.concat([definition, ...rows]);
  const header = Buffer.from([14, 32, 0, 0, 0, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54, 0, 0]);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body, Buffer.alloc(2)]);
}

test("the sets of a session are read one by one from the file of the watch", () => {
  assert.deepEqual(setsOf(fit([[40, 8, 60, true, 28], [90, 0, 0, false, 28], [42, 7, 62.5, true, 28], [30, 12, 0, true, 65535]])), [
    { exercise: "SQUAT", reps: 8, kg: 60, seconds: 40, rest_after: 90 },
    { exercise: "SQUAT", reps: 7, kg: 62.5, seconds: 42 },
    { exercise: "UNKNOWN", reps: 12, seconds: 30 },
  ]);
  assert.deepEqual(setsOf(Buffer.from("not a file at all")), []);
});
