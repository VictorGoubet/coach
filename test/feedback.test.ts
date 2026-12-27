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
import { shownDishes } from "../src/server/memory/dishes.ts";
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
  await save(t.store, {
    labels: [
      { kind: "measure", name: "charge", unit: "kg", daily: "max" },
      { kind: "exercise", name: "squat" },
      { kind: "measure", name: "charge", unit: "kg", daily: "max" },
      { kind: "exercise", name: "curl" },
    ],
    moments: [
      { activity: "musculation", title: "Muscu", day: "2026-11-20", of: { squat: [{ charge: 60 }], curl: [{ charge: 12 }] }, routine: null },
      { activity: "musculation", title: "Muscu", day: "2026-11-27", of: { squat: [{ charge: 62 }], curl: [{ charge: 12 }] }, routine: null },
      { activity: "musculation", title: "Muscu", day: "2026-12-04", of: { squat: [{ charge: 180 }], curl: [{ charge: 12 }] }, routine: null },
      { activity: "musculation", title: "Muscu", day: "2026-12-11", of: { squat: [{ charge: 65 }], curl: [{ charge: 12 }] }, routine: null },
      { activity: "musculation", title: "Muscu", day: "2026-12-18", of: { squat: [{ charge: 67 }], curl: [{ charge: 12 }] }, routine: null },
    ],
    notes: [{ topic: "program", title: "Force", text: "" }],
    routines: [{ title: "Muscu", activity: "other", steps: [{ name: "squat" }], why: "Début" }],
  });
  const card = async () => (await cards()).find((c) => c.name === "squat")!;
  assert.equal((await card()).record?.load, 67);
  await t.store.db.all("UPDATE value SET trust = 'guessed'");
  assert.equal((await card()).record, null);
  const found = (await direction(t.store))!;
  assert.equal(found.verdict, "unsure");
  assert.ok(!found.results.length && found.unsure.includes("squat"));
  assert.match(describeDirection(found).toString(), /Not enough sure figures for .*squat/);
});

test("a dish fills the day, portion by portion, as a range", async () => {
  await save(t.store, {
    labels: [
      { kind: "measure", name: "calories", unit: "kcal", daily: "sum", area: "food" },
      { kind: "measure", name: "protéines", unit: "g", daily: "sum", area: "food" },
      { kind: "dish", name: "Curry de pois chiches", also: ["curry"], card: { portion: "une assiette" }, figures: { calories: [500, 700], protéines: [20, 30] } },
      { kind: "dish", name: "yaourt", figures: { calories: 100 } },
    ],
    moments: [{ meal: "repas", title: "Déjeuner", figures: { protéines: 40 }, of: { curry: { portions: 1.5 }, Yaourt: { portions: 1 } } }],
  });
  const calories = await stats(t.store, { measure: "calories", agg: "sum" });
  assert.deepEqual([calories.value, calories.low, calories.high, calories.estimated], [1000, 850, 1150, true]);
  assert.equal((await stats(t.store, { measure: "protéines", agg: "sum" })).value, 40, "what they said wins");
  await assert.rejects(save(t.store, { moments: [{ meal: "repas", title: "x", of: { pizza: { portions: 1 } } }] }), /Curry de pois chiches/);
  await save(t.store, { labels: [{ kind: "dish", name: "curry", card: { note: "Lait de coco léger" }, rename: "curry maison" }] });
  await assert.rejects(save(t.store, { labels: [{ kind: "dish", name: "yaourt", remove: true }] }), /still names something/);
  assert.deepEqual((await shownDishes(t.store)).map((d) => [d.name, d.portion, d.measures?.length]), [["curry maison", "une assiette", 2], ["yaourt", undefined, 1]]);
  await forget(t.store, { labels: [{ kind: "measure", name: "calories" }] });
  assert.deepEqual((await shownDishes(t.store))[0]!.measures!.map((m) => m.name), ["protéines"]);
});

test("a pain keeps one level a day, with its place and side", async () => {
  const saved = await save(t.store, { moments: [
    { title: "Mollet douloureux", event: "other", start: "2026-12-20", end: null, effect: "adapt", day: "2026-12-20", of: { "mollet à droite": { pain: 6 } } },
  ] });
  const id = t.ids(saved, "moments")[0]!;
  await save(t.store, { moments: [{ id, of: { "mollet à droite": { pain: 4 } } }] });
  await save(t.store, { moments: [{ id, of: { "mollet à droite": { pain: 3 } } }] });
  assert.deepEqual((await t.store.events())[0]!.pain, { place: "mollet", side: "right", levels: [{ day: "2026-12-20", level: 6 }, { day: TODAY, level: 3 }] });
  assert.match(await essential(t.store), /Hurts: mollet, right side, out of 10: 6 on .*3 on /);
});

test("a session that depends on something is counted as nothing until it is known which one it was", async () => {
  await save(t.store, { labels: [{ kind: "measure", name: "distance", unit: "km", daily: "sum" }] });
  const saved = await save(t.store, { moments: [
    {
      activity: "course",
      title: "Footing",
      day: "2026-12-23",
      status: "planned",
      choices: [
        { if: "le mollet va bien", activity: "course", title: "10 km", planned: { distance: 10 } },
        { if: "il tire un peu", activity: "course", title: "5 km", how: "Doucement", planned: { distance: 5 } },
        { if: "il fait mal", activity: "rest", title: "Repos" },
      ],
    },
  ] });
  const id = t.ids(saved, "moments")[0]!;
  const one = async () => (await t.store.planned("2026-12-23", "2026-12-23"))[0]!;
  assert.equal((await one()).state, "unknown");
  assert.match(await essential(t.store), /depends on: \[moment \d+\] if le mollet va bien/);
  const ways = (await one()).choices;
  await save(t.store, { moments: [{ id: ways[1]!.id, choose: true }] });
  assert.deepEqual([(await one()).state, (await one()).content, (await one()).chosen, (await one()).measures[0]!.value], ["assumed", "Doucement", 2, 5]);
  await save(t.store, { moments: [{ id: ways[2]!.id, choose: true }] });
  assert.deepEqual([(await one()).state, (await one()).why], ["cancelled", "il fait mal"]);
  await save(t.store, { moments: [{ id: ways[0]!.id, choose: true }] });
  assert.deepEqual([(await one()).state, (await one()).why, (await one()).measures[0]!.value], ["assumed", "", 10]);
  await assert.rejects(save(t.store, { moments: [{ id, choose: true }] }), /is not one of several ways/);
});

test("one session of the program changes alone, and those to come follow", async () => {
  await save(t.store, {
    moments: [{ activity: "musculation", title: "Haut", day: "2026-12-28", routine: "Haut", repeat_weeks: 2 }],
    notes: [{ topic: "program", title: "P", text: "" }],
    routines: [
      { title: "Haut", activity: "other", days: [1], steps: [{ name: "tractions", sets: 4 }], figures: { duration: 60 }, why: "Début" },
      { title: "Footing", activity: "other", days: [3], why: "Début" },
    ],
  });
  const saved = await save(t.store, { routines: [
    { title: "Haut", days: [2], aim: "Garder la force", figures: { duration: 45 }, rename: "Haut du corps", why: "Le lundi ne passe plus" },
  ] });
  const sessions = (await program(t.store))!.sessions!;
  assert.deepEqual(sessions.map((s) => [s.title, s.days, s.duration, s.exercises?.length]), [["Haut du corps", [2], "45 min", 1], ["Footing", [3], undefined, undefined]]);
  assert.deepEqual((await t.store.planned("2026-12-28", "2027-01-10")).filter((p) => p.title !== "Footing").map((p) => [p.title, p.start]), [["Haut du corps", "2026-12-29"], ["Haut du corps", "2027-01-05"]]);
  assert.equal((saved.planned_changed as number[]).length, 2);
  await assert.rejects(save(t.store, { routines: [{ title: "Footing", rename: "Haut du corps", why: "x" }] }), /already called/);
});

test("one passage of a document changes, only when it is found once", async () => {
  const id = t.ids(await save(t.store, { notes: [{ topic: "strategy", title: "But", text: "Courir 10 km. Dormir mieux. Courir 5 km.", recall: "always" }] }), "notes")[0]!;
  const { read } = (await show(t.store, "note", id)) as { read?: number };
  const change = (old: string, next: string) => save(t.store, { notes: [{ id, replace: [{ old, new: next }], ...(read ? { read } : {}) }] });
  await assert.rejects(change("Courir", "Nager"), /is there 2 times/);
  await assert.rejects(change("Voler", "Nager"), /is there 0 times/);
  await change("10 km", "$& 12 km");
  assert.equal((await t.store.documents()).find((d) => d.id === id)!.body, "Courir $& 12 km. Dormir mieux. Courir 5 km.");
});

test("an event without an end names only the sessions of the next days", async () => {
  await save(t.store, { moments: Array.from({ length: 24 }, (_, i) => ({ activity: "sport", title: `Séance ${i}`, day: addDays(TODAY, i), status: "planned" as const })) });
  const saved = await save(t.store, { moments: [{ title: "Mollet", event: "other", start: "2026-12-10", end: null, effect: "adapt" }] });
  assert.equal((saved.sessions_during as object[]).length, 10);
});

test("the coach reads what was said of the item, and where the rest is", async () => {
  const run = await t.say(`${"Rien de particulier au bureau aujourd'hui. ".repeat(12)}Le footing de ce matin était dur, mollet sensible. ${"Et sinon on part en vacances bientôt. ".repeat(8)}`);
  const other = await t.say("Tu peux me rappeler mon menu de la semaine ?");
  const id = t.ids(await save(t.store, { messages: [run, other], moments: [{ log: "course", title: "Footing", text: "Mollet sensible" }] }), "moments")[0]!;
  const brief = await show(t.store, "moment", id) as { said: { id: number; text: string }[]; other_messages: number[] };
  assert.deepEqual([brief.said.map((m) => m.text), brief.other_messages], [["Le footing de ce matin était dur, mollet sensible."], [other]]);
});

test("the picture chosen for an exercise is named", async () => {
  const saved = await save(t.store, { labels: [{ kind: "exercise", name: "rowing", card: { picture: "dumbbell incline row" } }] });
  const [chosen] = saved.pictures_chosen as { name: string; picture: string }[];
  assert.match(chosen!.picture, /row/i);
  assert.equal(saved.pictures_not_found, undefined);
  assert.equal((await cards()).find((c) => c.name === "rowing")!.picture, chosen!.picture);
});

test("planned and done are counted week by week, leaving out what was on hold", async () => {
  const saved = await save(t.store, { moments: [
    { activity: "sport", title: "Séance", day: "2026-12-10", status: "planned" },
    { title: "Grippe", event: "other", start: "2026-12-14", end: "2026-12-16", effect: "pause" },
    { activity: "sport", title: "Séance", day: "2026-12-01", status: "planned" },
    { activity: "sport", title: "Séance", day: "2026-12-03", status: "missed" },
    { activity: "sport", title: "Séance", day: "2026-12-08", status: "cancelled" },
    { activity: "sport", title: "Séance", day: "2026-12-15", status: "planned" },
    { activity: "sport", title: "Séance", day: "2026-12-17", status: "cancelled" },
    { activity: "sport", title: "Séance", day: "2026-12-22", status: "planned" },
    { activity: "sport", title: "Séance", day: "2026-12-25" },
  ] });
  await save(t.store, { moments: [{ id: t.ids(saved, "moments")[0]!, status: "done" }] });
  assert.deepEqual((await evolution(t.store, { days: "28" })).plan, { by: "week", points: [
    { start: "2026-11-30", planned: 2, done: 1, assumed: 1 },
    { start: "2026-12-07", planned: 1, done: 1, assumed: 0 },
    { start: "2026-12-14", planned: 0, done: 0, assumed: 0 },
    { start: "2026-12-21", planned: 1, done: 1, assumed: 1 },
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

  await save(t.store, { moments: [
    { title: "Mollet", event: "other", start: "2026-12-20", end: null, effect: "adapt", back_on: TODAY, ask: "Comment va ton mollet ?" },
    { title: "Mariage", event: "other", start: "2026-12-23", back_on: TODAY },
    { title: "Vieux", event: "other", start: "2026-12-01", back_on: "2026-12-10" },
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
  await save(t.store, { moments: [{ title: "Voyage", event: "other", start: "2026-12-26", back_on: "2026-12-26" }] });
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
