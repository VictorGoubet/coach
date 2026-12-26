import assert from "node:assert/strict";
import { staminaOf } from "../src/server/progress/stamina.ts";
import { beforeEach, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { restoreArchive } from "../src/server/data/archive.ts";
import { Store } from "../src/server/data/store.ts";
import { createApp } from "../src/server/http/api.ts";
import { save } from "../src/server/memory/save.ts";
import { stats } from "../src/server/progress/stats.ts";
import { trends } from "../src/server/progress/trends.ts";
import { PASSWORD, TOKEN, fakeStore } from "./helpers.ts";

const KEY = "a-key-shown-once-by-garmin";

/** Answers like Garmin's server, in the shapes of its published description. */
function fakeGarmin() {
  const g = {
    key: KEY,
    down: false,
    broken: new Set<string>(),
    calls: [] as string[],
    tokens: 0,
    activities: [] as Record<string, unknown>[],
    sleep: [] as Record<string, unknown>[],
    days: [] as Record<string, unknown>[],
    hrv: [] as Record<string, unknown>[],
    weight: [] as Record<string, unknown>[],
    vo2: [] as Record<string, unknown>[],
    other: {} as Record<string, unknown>,
    gate: Promise.resolve() as Promise<unknown>,
    fetch: (async (input: string, init: RequestInit) => {
      const url = new URL(input);
      const authorization = new Headers(init.headers).get("Authorization")!;
      await g.gate;
      g.calls.push(`${init.method} ${url.pathname}`);
      if (g.down) throw new TypeError("fetch failed");
      if (url.hostname !== "personal.connectapi.garmin.com") throw new Error("wrong host");
      if (init.method === "POST") {
        if (authorization !== `ApiKey ${g.key}`) return new Response("no", { status: 401 });
        return new Response(`header.${++g.tokens}.signature`);
      }
      if (authorization !== `Bearer header.${g.tokens}.signature`) return new Response("no", { status: 401 });
      const [from, to] = [url.searchParams.get("startDate") ?? url.pathname.split("/").at(-2)!, url.searchParams.get("endDate") ?? url.pathname.split("/").at(-1)!];
      const within = (rows: Record<string, unknown>[]) => rows.filter((r) => String(r.calendarDate) >= from && String(r.calendarDate) <= to);
      const answers: [string, () => unknown][] = [
        ["/activitylist-service/", () => {
          const type = url.searchParams.get("activityType");
          const start = Number(url.searchParams.get("start"));
          return g.activities
            .filter((a) => String(a.startTimeLocal).slice(0, 10) >= from && String(a.startTimeLocal).slice(0, 10) <= to)
            .filter((a) => !type || (a.activityType as { typeKey: string }).typeKey === type)
            .slice(start, start + Number(url.searchParams.get("limit")));
        }],
        ["/usersummary-service/v2/dailysummaries", () => ({ data: within(g.days) })],
        ["/sleep-service/sleep/dailySleepSummariesByDate", () => within(g.sleep)],
        ["/hrv-service/hrv/daily/", () => (within(g.hrv).length ? { hrvSummaries: within(g.hrv) } : undefined)],
        ["/weight-service/weight/all/", () => within(g.weight)],
        ["/metrics-service/metrics/maxmet/daily/", () => g.vo2],
        ...Object.entries(g.other).map(([path, answer]): [string, () => unknown] => [path, () => answer]),
      ];
      const [path, answer] = answers.find(([p]) => url.pathname.startsWith(p)) ?? [];
      if (!path) return new Response("no", { status: 404 });
      if (g.broken.has(path)) return new Response("oops", { status: 500 });
      const body = answer!();
      return body instanceof Buffer ? new Response(new Uint8Array(body)) : body === undefined ? new Response(null, { status: 204 }) : Response.json(body);
    }) as unknown as typeof fetch,
  };
  return g;
}

let g: ReturnType<typeof fakeGarmin>;
let t: Awaited<ReturnType<typeof fakeStore>>;
let app: ReturnType<typeof createApp>;
let cookie: string;
let work: Promise<unknown>[];

const send = async (method: string, path: string, body?: unknown, as: "coach" | "person" = "coach") => {
  const response = await app.request(`/api/${path}`, {
    method,
    headers: as === "coach" ? { Authorization: `Bearer ${TOKEN}` } : { Cookie: cookie, "X-Coach": "1" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, text, json: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : undefined };
};
const settled = async () => void (await Promise.all(work.splice(0)));
const connect = async () => {
  const answer = await send("POST", "sources/garmin", { key: ` ${KEY}\n` }, "person");
  await settled();
  return answer;
};
const later = (minutes: number) => (t.clock.now = new Date(t.clock.now.getTime() + minutes * 60_000));

beforeEach(async () => {
  g = fakeGarmin();
  t = await fakeStore();
  work = [];
  app = createApp(t.database, { token: TOKEN, password: PASSWORD }, { clock: () => t.clock.now, sources: { fetch: g.fetch, background: (w) => work.push(w) } });
  const login = await app.request("/api/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }) });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
});

const activity = (id: number, type: string, start: string, rest: object = {}) => ({
  activityId: id, activityName: `Session ${id}`, activityType: { typeKey: type, typeId: 3 }, startTimeLocal: `${start}:00`, duration: 3600, ownerFullName: "Alex Someone",
  startLatitude: 48.85, startLongitude: 2.35, isFavorite: false, ...rest,
});

test("only the person connects a watch, with a key that Garmin accepts, kept encrypted and out of the copies", async () => {
  assert.equal((await send("POST", "sources/garmin", { key: KEY })).status, 401);
  const wrong = await send("POST", "sources/garmin", { key: "another-key-entirely" }, "person");
  assert.match(wrong.text, /Garmin Connect refuses this key.*key_refused/);
  assert.equal((await send("GET", "sources", undefined, "person")).json[0].connected, false);

  assert.deepEqual((await connect()).json, {
    name: "garmin", label: "Garmin Connect", key_page: "https://connect.garmin.com/app/settings/personalApiToken",
    connected: true, last_ok: "2026-12-24T09:00:00.000Z", history_from: "2026-12-18", error: null,
  });
  assert.doesNotMatch(await t.everything(), new RegExp(KEY));

  const archive = Buffer.from(await (await app.request("/api/export", { headers: { Authorization: `Bearer ${TOKEN}` } })).arrayBuffer());
  const other = await fakeStore();
  await restoreArchive(other.database, archive);
  assert.equal((await other.store.db.all("SELECT * FROM source")).length, 0);
});

test("any sport comes in with everything the watch measured, and never where the person lives", async () => {
  g.activities = [
    activity(1, "bouldering", "2026-12-20T18:00", { splitSummaries: [{ splitType: "CLIMB_SEND", noOfSplits: 9, numFalls: 4, maxGradeValue: { valueKey: "6B", gradingSystem: "FONT" }, duration: 900 }] }),
    activity(2, "lap_swimming", "2026-12-21T07:00", { distance: 1500, averageSwolf: 38, poolLength: 2500, averageSpeed: 0.9 }),
    activity(3, "judo_from_the_future", "2026-12-21T19:00", { averageHR: 151, calories: 640, unheardOf: 12 }),
    activity(4, "strength_training", "2026-12-22T12:00", { totalReps: 80, summarizedExerciseSets: [{ category: "SQUAT", sets: 4, reps: 32, maxWeight: 82500, volume: 2400000, duration: 240000 }] }),
    activity(5, "wheelchair_push_run", "2026-12-23T10:00", { distance: 8000, avgWheelchairCadence: 62 }),
    activity(6, "single_gas_diving", "2026-12-23T14:00", { maxDepth: 1850, bottomTime: 2400 }),
  ];
  await connect();
  const texts = (await send("GET", "pending")).json.map((m: { text: string }) => m.text);
  assert.equal(texts.length, 6);
  const all = texts.join("\n\n");
  for (const words of [
    "type bouldering", '"numFalls":4', '"valueKey":"6B"', "averageSwolf: 38", "poolLength: 25 m", "distance: 1500 m (1.5 km)",
    "type judo_from_the_future", "unheardOf: 12", "averageHR: 151 bpm", '"maxWeight":"82.5 kg"', '"duration":"4 min"',
    "avgWheelchairCadence: 62 strokes/min", "maxDepth: 18.5 m", "duration: 3600 s (60 min)", "20 December 2026 (2026-12-20) at 18:00",
  ])
    assert.ok(all.includes(words), words);
  assert.doesNotMatch(all, /48[.,]85|Latitude|Alex Someone|isFavorite/);
});

test("an activity waits until the coach files it, comes once, and does not come back after being erased", async () => {
  const plan = await save(t.store, { measures: [{ name: "duration", unit: "min", daily: "sum" }], planned: [{ title: "Judo", type: "session", start: "2026-12-23", silence: "done", measures: [{ name: "duration", value: 90 }] }] });
  const planned = t.ids(plan, "planned")[0]!;
  g.activities = [activity(7, "judo", "2026-12-23T19:00", { duration: 5100 })];
  await connect();

  const context = (await send("GET", "context")).text;
  assert.match(context, /Watch activities to file \(1\)[\s\S]*type judo/);
  const turn = await send("POST", "messages", { uid: "message-1", session: "s1", text: "Hello" });
  assert.match(turn.json.context, /The watch recorded this[\s\S]*type judo/);
  const waiting = (await send("GET", "pending?session=s1")).json;
  assert.equal(waiting.length, 2);

  const watch = waiting.find((m: { source: string }) => m.source === "watch").id;
  const saved = await send("POST", "save", { messages: [watch], entries: [{ type: "session", title: "Judo", planned_id: planned, day: "2026-12-23", measures: [{ name: "duration", value: 85 }] }] });
  assert.equal(saved.status, 200);
  assert.equal((await stats(t.store, { name: "duration" })).value, 85);

  later(11);
  await send("GET", "context");
  await settled();
  assert.equal((await send("GET", "pending?session=s1")).json.filter((m: { source: string }) => m.source === "watch").length, 0);

  await send("POST", "forget", { entries: saved.json.entries });
  assert.doesNotMatch(await t.everything(), /type judo/);
  later(11);
  await send("GET", "context");
  await settled();
  assert.doesNotMatch(await t.everything(), /type judo/);
});

test("nights and days become figures, updated in place and kept out of the journal", async () => {
  g.sleep = [
    { calendarDate: "2026-12-23", sleepTimeSeconds: 27000, sleepScores: { overall: { value: 80 } } },
    { calendarDate: "2026-12-24", sleepTimeSeconds: 25200, deepSleepSeconds: 3600, sleepStartTimestampLocal: Date.parse("2026-12-23T23:10:00Z"), sleepEndTimestampLocal: "2026-12-24T06:45:00.0" },
  ];
  g.days = [
    { calendarDate: "2026-12-23", movement: { steps: { value: 9000 }, pushes: { value: null } }, stress: { avgLevel: -1 }, heartRate: { restingValue: 50 } },
    { calendarDate: "2026-12-24", movement: { steps: { value: 300 } }, heartRate: { restingValue: 48 }, bodyBattery: { maxValue: 88 } },
  ];
  g.hrv = [{ calendarDate: "2026-12-24", lastNightAvg: 62, status: "BALANCED", baseline: { balancedLow: 55, balancedUpper: 70 } }];
  g.weight = [{ calendarDate: "2026-12-24", weight: 71200, timestampGMT: 2 }, { calendarDate: "2026-12-24", weight: 71900, timestampGMT: 1 }];
  g.vo2 = [{ generic: { calendarDate: "2026-12-22", vo2MaxPreciseValue: 51.3 }, cycling: { calendarDate: "2026-12-22", vo2MaxValue: 55 }, rowing: null }];
  await save(t.store, { measures: [{ name: "Poids du matin", unit: "kg", daily: "mean", aliases: ["poids"] }, { name: "pas", unit: "thousands", daily: "sum" }] });
  await connect();

  const value = async (name: string, subject?: string) => (await stats(t.store, { name, agg: "last", ...(subject ? { subject } : {}) })).value;
  assert.equal(await value("sommeil"), 7);
  assert.equal(await value("VFC"), 62);
  assert.equal(await value("Poids du matin"), 71.2, "the measure the person already follows is used");
  assert.equal(await value("VO2 max"), 51.3);
  assert.equal(await value("VO2 max", "vélo"), 55);
  assert.equal(await value("pas (montre)"), 9000, "today's steps are not counted before the day is over");
  await assert.rejects(value("stress"), /Unknown measure/, "a missing figure is not a zero");

  const context = (await send("GET", "context")).text;
  assert.match(context, /## Watch\nThursday,? 24 December: .*sommeil 7 h.*Asleep at 23:10, up at 06:45\. Sleep: deep 60 min\..*usual range 55 to 70 ms/);
  assert.equal((await send("GET", "search?kind=entry")).json.length, 0);
  assert.equal((await t.store.watchToday())!.day, "2026-12-24");

  g.sleep[1]!.sleepTimeSeconds = 26100;
  later(11);
  await send("GET", "context");
  await settled();
  assert.equal(await value("sommeil"), 7.25);
  assert.equal((await t.store.watchDays("2026-12-24", "2026-12-24")).length, 1);
});

test("a resting heart rate without a night is shown as unreliable and stays out of the usual", async () => {
  const day = (i: number) => `2026-12-${String(i).padStart(2, "0")}`;
  for (let i = 10; i <= 24; i++) {
    const worn = i < 18;
    g.days.push({ calendarDate: day(i), heartRate: { restingValue: worn ? 50 : 100 } });
    if (worn) g.sleep.push({ calendarDate: day(i), sleepTimeSeconds: 27000 });
  }
  await connect();
  await settled();
  const heart = async () => (await t.store.watchToday())!.values.find((v) => v.key === "resting_heart_rate")!;
  assert.deepEqual([(await heart()).value, (await heart()).usual, (await heart()).unreliable], [100, 50, true]);
  assert.match((await send("GET", "context")).text, /100 bpm \(unreliable: no night recorded\)/);
  const week = (await send("GET", "context?level=more")).text;
  assert.match(week, /\[entry \d+\] [^\n]*23 December: [^\n]*100 bpm \(unreliable/);
  assert.match(week, /\[entry \d+\] [^\n]*17 December: [^\n]*50 bpm, /);

  g.sleep.push({ calendarDate: day(24), sleepTimeSeconds: 27000 });
  later(11);
  await send("GET", "context");
  await settled();
  assert.equal((await heart()).unreliable, false);
});

test("a watch only worn for sport says nothing of the rest of the day, and nothing is lost", async () => {
  g.days.push({ calendarDate: "2026-12-22", heartRate: { restingValue: 100 }, movement: { steps: { value: 3000 } } }, { calendarDate: "2026-12-23", heartRate: { restingValue: 101 }, movement: { steps: { value: 4000 } } });
  g.weight = [{ calendarDate: "2026-12-23", weight: 71200, timestampGMT: 1 }];
  await connect();
  await settled();
  const seen = async () => [(await trends(t.store, "28")).map((x) => x.key), (await t.store.watchFigures("2026-12-22", "2026-12-24")).flatMap((d) => d.values.map((v) => v.key))];
  assert.ok((await seen())[1]!.includes("steps"));
  await save(t.store, { person: { watch: "sport" } });
  assert.deepEqual(await seen(), [[], ["weight"]]);
  assert.match((await send("GET", "context?level=more")).text, /only worn for sport/);
  const heart = async () => (await stats(t.store, { name: "fréquence cardiaque au repos", agg: "last" })).value;
  assert.equal(await heart(), null);
  await save(t.store, { entries: [{ type: "note", title: "Pulse at the doctor's", measures: [{ name: "fréquence cardiaque au repos", value: 52 }] }] });
  assert.equal(await heart(), 52, "what the person says still counts");
  await save(t.store, { person: { watch: "always" } });
  assert.ok((await seen())[1]!.includes("steps"));
});

test("exercises come in with their muscle, follow the activity when it is filed, and complete the past", async () => {
  const sets = [{ category: "ROW", sets: 4, reps: 40, maxWeight: 60000 }, { category: "PULL_UP", subCategory: "LAT_PULLDOWN", sets: 3, reps: 30, maxWeight: 55000 }, { category: "UNKNOWN", sets: 5, reps: 50, maxWeight: 90000 }];
  g.activities = [activity(20, "strength_training", "2026-12-23T12:00", { totalSets: 12, summarizedExerciseSets: sets }), activity(21, "strength_training", "2026-10-05T12:00", { totalSets: 4 })];
  await connect();
  await settled();
  const value = async (name: string, subject: string) => (await stats(t.store, { name, subject, agg: "sum" })).value;
  const watch = (await send("GET", "pending")).json.find((m: { source: string }) => m.source === "watch").id;
  await save(t.store, { messages: [watch], entries: [{ type: "gym", title: "Back", day: "2026-12-23", measures: [{ name: "durée", value: 60 }] }] });
  assert.equal(await value("séries par muscle", "dos"), 7);
  assert.equal((await stats(t.store, { name: "charge max par exercice", subject: "tirage vertical", agg: "max" })).value, 55);

  g.activities[1] = activity(21, "strength_training", "2026-10-05T12:00", { totalSets: 4, summarizedExerciseSets: [sets[0]] });
  await t.store.db.all("UPDATE source SET activities_done = false");
  for (let i = 0; i < 2; i++) {
    later(11);
    await send("GET", "context");
    await settled();
  }
  assert.equal(await value("séries par muscle", "dos"), 11, "once, and the filed one is not counted twice");
});

test("a figure or a day the person erased stays away, until they connect again", async () => {
  g.weight = [{ calendarDate: "2026-12-24", weight: 71.2, timestampGMT: 1 }];
  g.sleep = [{ calendarDate: "2026-12-23", sleepTimeSeconds: 27000 }];
  await connect();
  const weight = (await t.store.measures()).find((m) => m.name === "poids")!.id;
  const [night] = await t.store.watchDays("2026-12-23", "2026-12-23");
  await send("POST", "forget", { measures: [weight], entries: [night!.id] });
  g.weight.push({ calendarDate: "2026-12-23", weight: 70, timestampGMT: 1 });
  later(11);
  await send("POST", "sources/sync");
  await settled();
  const followed = async () => (await send("GET", "measures")).json.map((m: { name: string }) => m.name);
  assert.ok(!(await followed()).includes("poids"));
  assert.equal((await t.store.watchDays("2026-12-23", "2026-12-23")).length, 0);
  later(11);
  await connect();
  assert.ok((await followed()).includes("poids"));
});

test("the past fills up by itself, and old activities go into the journal without waiting", async () => {
  for (let i = 1; i <= 360; i++) g.sleep.push({ calendarDate: new Date(Date.parse("2026-12-24T00:00:00Z") - i * 86_400_000).toISOString().slice(0, 10), sleepTimeSeconds: 28800 });
  g.activities = [activity(1, "running", "2026-11-02T19:00")];
  await connect();
  for (let i = 0; i < 9; i++) {
    later(11);
    await send("GET", "context");
    await settled();
  }
  assert.equal((await stats(t.store, { name: "sommeil", agg: "mean" })).days, 360);
  assert.equal((await send("GET", "pending")).json.length, 0);
  assert.deepEqual((await send("GET", "journal")).json.entries.map((e: { title: string; type: string; day: string }) => [e.title, e.type, e.day]), [["Session 1", "course à pied", "2026-11-02"]]);
  assert.equal((await stats(t.store, { name: "durée", agg: "sum" })).value, 60);
  assert.equal((await send("GET", "sources")).json[0].history_from, null);
  await send("POST", "save", { person: { language: "en" } }, "person");
  assert.deepEqual((await send("GET", "journal?type=running")).json.types, [{ type: "running", count: 1 }]);
  const before = g.calls.length;
  later(11);
  await send("GET", "context");
  await settled();
  assert.equal(g.calls.length - before, 6, "then only the last days are read");
});

test("Garmin is asked at most every ten minutes, and once for many questions at the same time", async () => {
  await connect();
  later(11);
  const before = g.calls.length;
  await Promise.all(Array.from({ length: 5 }, () => send("GET", "context")));
  await settled();
  const once = g.calls.length - before;
  assert.equal(g.calls.filter((c) => c.includes("activitylist")).length, 3, "once to connect, once for the past, once later");
  await send("GET", "context");
  await settled();
  assert.equal(g.calls.length - before, once);
});

test("an outage never blocks the conversation nor loses what one address still gives", async () => {
  g.sleep = [{ calendarDate: "2026-12-24", sleepTimeSeconds: 25200 }];
  await connect();
  g.down = true;
  later(11);
  const context = await send("GET", "context");
  assert.equal(context.status, 200);
  assert.match(context.text, /sommeil 7 h/);
  assert.equal((await send("GET", "sources")).json[0].error, "unavailable");
  t.on("2026-12-29");
  assert.match((await send("GET", "context")).text, /Garmin Connect has not answered for several days/);
  assert.equal((await send("GET", "sources/garmin/zones")).status, 503);

  g.down = false;
  g.activities = [activity(9, "tennis", "2026-12-26T10:00")];
  later(11);
  await send("GET", "context");
  await settled();
  assert.match((await send("GET", "context")).text, /type tennis/, "what happened during the outage comes in");
  assert.equal((await send("GET", "sources")).json[0].error, null);
});

test("a slow Garmin is left behind and finishes on its own", async () => {
  await connect();
  g.activities = [activity(9, "surfing", "2026-12-24T07:00")];
  later(11);
  let open = () => {};
  g.gate = new Promise<void>((resolve) => (open = resolve));
  const started = Date.now();
  assert.doesNotMatch((await send("GET", "context")).text, /surfing/);
  assert.ok(Date.now() - started < 7_000);
  open();
  await settled();
  assert.match((await send("GET", "context")).text, /type surfing/);
});

test("an expired key is said once, clearly, and a new one repairs everything", async () => {
  await connect();
  g.key = "the-next-key";
  g.tokens++;
  later(11);
  assert.match((await send("GET", "context")).text, /Garmin Connect refuses the key/);
  assert.match((await send("GET", "sources/garmin/sleep")).text, /has expired or was deleted/);
  assert.equal((await send("POST", "sources/garmin", { key: "the-next-key" }, "person")).json.error, null);
  await settled();
  assert.doesNotMatch((await send("GET", "context")).text, /Garmin Connect refuses/);
});

test("the coach reads anything else on demand, thinned out and in clear units", async () => {
  const start = Date.parse("2026-12-24T05:00:00Z");
  g.other = {
    "/wellness-service/wellness/dailyHeartRate": { calendarDate: "2026-12-24", userProfilePK: 42, maxHeartRate: 160, heartRateValues: Array.from({ length: 720 }, (_, i) => [start + i * 120_000, 60]) },
    "/activity-service/activity/12": { activityId: 12, summaryDTO: { distance: 21097, averageSpeed: 3.2, maxDepth: 12 }, locationName: "Annecy" },
  };
  g.activities = Array.from({ length: 130 }, (_, i) => activity(i + 1, i % 2 ? "cycling" : "rowing", `2026-${i < 65 ? "10" : "11"}-15T10:00`, { distance: 10_000 }));
  await connect();
  const heart = (await send("GET", "sources/garmin/heart_rate?day=2026-12-24")).json;
  assert.ok(heart.heartRateValues.length <= 96);
  assert.deepEqual(heart.heartRateValues[0], ["06:00", 60]);
  assert.equal(heart.userProfilePK, undefined);
  const one = (await send("GET", "sources/garmin/activity?id=12")).json;
  assert.equal(one.summaryDTO.distance, "21097 m (21.1 km)");
  assert.match(one.summaryDTO.averageSpeed, /11.5 km\/h, 5:13 \/km/);
  assert.equal(one.summaryDTO.maxDepth, "12 m");
  const many = (await send("GET", "sources/garmin/activities?from=2026-10-01&to=2026-12-24")).json;
  assert.deepEqual(many.totals.cycling, { activities: 65, hours: 65, km: 650, climbed_m: 0 });
  assert.equal(many.by_month["2026-10"].rowing.activities, 33);
  assert.equal(many.not_shown, undefined);
  assert.equal((await send("GET", "sources/garmin/activities?from=2026-10-01&type=rowing")).json.activities.length, 65);

  assert.equal((await send("GET", "sources/garmin/activity?id=../../userprofile")).status, 400);
  assert.equal((await send("GET", "sources/garmin/settings")).status, 400);
  assert.equal((await send("GET", "sources/garmin/hydration?from=2026-01-01")).status, 400);
  assert.equal((await send("GET", "sources/garmin/cycle")).status, 404);
  assert.equal((await send("DELETE", "sources/garmin")).status, 401, "the coach cannot");
  await send("DELETE", "sources/garmin", undefined, "person");
  assert.equal((await send("GET", "sources/garmin/sleep")).status, 409);
});

test("the exercises of one activity and a type under another are read, though Garmin gives neither directly", async () => {
  const lift = activity(7, "strength_training", "2026-12-20T18:00", {
    activityType: { typeKey: "strength_training", typeId: 13, parentTypeId: 29 },
    summarizedExerciseSets: [{ category: "SQUAT", subCategory: "BARBELL_BACK_SQUAT", sets: 4, reps: 32, maxWeight: 100_000 }],
  });
  g.activities = [lift, activity(8, "fitness_equipment", "2026-12-21T18:00", { activityType: { typeKey: "fitness_equipment", typeId: 29, parentTypeId: 17 } }), activity(9, "running", "2026-12-22T18:00")];
  g.other = {
    "/activity-service/activity/7/workouts": [], "/activity-service/activity/7": { activityId: 7, summaryDTO: { startTimeLocal: "2026-12-20T18:00:00.0" } },
    "/activity-service/activity/9/workouts": [], "/activity-service/activity/9": { activityId: 9, summaryDTO: { startTimeLocal: "2026-12-22T18:00:00.0" } },
  };
  await connect();
  assert.match((await send("GET", "sources/garmin/workouts?id=7")).text, /BARBELL_BACK_SQUAT.*"sets":4/);
  assert.match((await send("GET", "sources/garmin/workouts?id=7")).text, /no_set_by_set.*404/, "and it says why there is nothing set by set");
  g.other["/download-service/files/activity/7"] = Buffer.from("not a file");
  assert.match((await send("GET", "sources/garmin/workouts?id=7")).text, /holds no set/);
  assert.match((await send("GET", "sources/garmin/workouts?id=9")).text, /recognised no exercise/);
  const of = async (type: string) => (await send("GET", `sources/garmin/activities?from=2026-12-01&type=${type}`)).json;
  assert.equal((await of("strength_training")).activities.length, 1);
  assert.equal((await of("fitness_equipment")).activities.length, 2, "with the ones under it");
  assert.deepEqual((await of("judo")).types_there_are.sort(), ["fitness_equipment", "running", "strength_training"]);
  assert.equal(g.calls.some((c) => c.includes("activityType=")), false);
});

test("the watch's figures are named in the person's language, and stay the same measures when it changes", async () => {
  g.sleep = [{ calendarDate: "2026-12-23", sleepTimeSeconds: 27000 }, { calendarDate: "2026-12-24", sleepTimeSeconds: 25200 }];
  g.vo2 = [{ cycling: { calendarDate: "2026-12-22", vo2MaxValue: 55 } }];
  await connect();
  /** Each request reads the measures afresh. */
  const fresh = () => new Store(t.store.db, () => t.clock.now);
  const names = async () => (await fresh().measures()).map((m) => [m.name, m.subject]);
  assert.deepEqual(await names(), [["sommeil", null], ["VO2 max", "vélo"]].sort());

  assert.equal((await send("POST", "save", { person: { language: "en" } }, "person")).status, 200);
  assert.equal((await send("GET", "person", undefined, "person")).json.language, "en");
  g.sleep[1]!.sleepTimeSeconds = 28800;
  g.vo2 = [{ cycling: { calendarDate: "2026-12-23", vo2MaxValue: 56 } }];
  g.hrv = [{ calendarDate: "2026-12-24", lastNightAvg: 62 }];
  later(11);
  await send("POST", "sources/sync");
  await settled();
  assert.equal((await fresh().measures()).length, 3, "no second sleep nor second VO2 max");
  assert.equal((await stats(fresh(), { name: "sleep", agg: "last" })).value, 8);
  assert.equal((await stats(fresh(), { name: "VO2 max", subject: "cycling", agg: "last" })).value, 56);
  assert.equal((await fresh().findMeasure("HRV")).name, "HRV");
  assert.equal((await fresh().findMeasure("VFC")).name, "HRV");
  assert.deepEqual((await t.store.watchToday())!.values.map((v) => v.key).sort(), ["hrv", "sleep"]);
});

test("an activity never counts twice with what was told or planned, and gives way to what the coach writes", async () => {
  const plan = await save(t.store, { measures: [{ name: "durée", unit: "min", daily: "sum" }], planned: [{ title: "Easy jog", type: "jog", start: "2026-12-22", silence: "done", measures: [{ name: "durée", value: 45 }] }] });
  g.activities = [activity(1, "running", "2026-12-22T18:00"), activity(2, "yoga", "2026-12-23T18:00"), activity(3, "walking", "2026-12-23T08:00")];
  await connect();
  const total = async () => (await stats(t.store, { name: "durée", agg: "sum" })).value;
  assert.equal(await total(), 45 + 60 + 60, "the planned day waits for the coach, the others count");
  const journal = async () => (await send("GET", "journal")).json;
  assert.deepEqual((await journal()).entries.map((e: { auto: string }) => e.auto), ["activity", "activity", "waiting"]);

  const number = new Map((await send("GET", "pending")).json.map((m: { id: number; text: string }) => [/type (\w+)/.exec(m.text)![1], m.id]));
  await send("POST", "save", {
    messages: [number.get("yoga"), number.get("running")], nothing: [number.get("walking")],
    entries: [
      { type: "run", title: "Easy run", day: "2026-12-22", planned_id: t.ids(plan, "planned")[0], measures: [{ name: "durée", value: 50 }] },
      { type: "yoga", title: "Slow yoga", day: "2026-12-23", measures: [{ name: "durée", value: 55 }] },
    ],
  });
  assert.equal(await total(), 105);
  assert.deepEqual((await journal()).entries.map((e: { title: string; auto: null }) => [e.title, e.auto]), [["Slow yoga", null], ["Easy run", null]]);
  const replaced = await t.store.db.all<{ old: string; new: string }>("SELECT o.day AS old, n.day AS new FROM entry o JOIN entry n ON n.id = o.replaced_by");
  assert.ok(replaced.length === 2 && replaced.every((x) => x.old === x.new), "each gives way to the one of its day");
});

test("trends show every measure there is, summed up as it should be", async () => {
  for (let i = 0; i < 40; i++) {
    const day = new Date(Date.parse("2026-12-23T00:00:00Z") - i * 86_400_000).toISOString().slice(0, 10);
    g.sleep.push({ calendarDate: day, sleepTimeSeconds: 28800 });
    if (i % 4 === 0) g.activities.push(activity(i + 1, "something_new", `${day}T10:00`, { distance: 5000 }));
  }
  await connect();
  const found = (await send("GET", "evolution?days=28", undefined, "person")).json.trends;
  const of = (name: string) => found.find((x: { name: string }) => x.name === name);
  const [night] = (await send("GET", "evolution?days=28&health=", undefined, "person")).json.trends;
  assert.deepEqual([night.name, night.agg, night.value, of("sommeil")], ["sommeil", "mean", 8, undefined], "health has its own place");
  assert.deepEqual([of("distance").subject, of("distance").agg, of("distance").value], ["something new", "sum", 35]);
  const one = (await send("GET", `trends/${of("distance").id}?days=90`, undefined, "person")).json;
  assert.equal(one.stats.value, 50);
  assert.equal((await send("GET", "evolution?days=12")).status, 400);
});

test("a database from before keeps its connection and what was erased", async () => {
  await connect();
  const { key } = (await t.store.db.get<{ key: string }>("SELECT key FROM source"))!;
  await t.store.db.all("DELETE FROM source");
  await t.store.db.all("CREATE TABLE garmin (id INT, key TEXT, tried_at TEXT, last_ok TEXT, paused_until TEXT, history_from TEXT, error TEXT)");
  await t.store.db.all("CREATE TABLE garmin_seen (uid TEXT)");
  await t.store.db.all("INSERT INTO garmin (id, key, last_ok) VALUES (1, ?, '2026-12-24T08:00:00.000Z')", key);
  await t.store.db.all("INSERT INTO garmin_seen VALUES ('garmin-measure-poids'), ('garmin-activity-4')");
  await t.migrate();
  g.activities = [activity(4, "judo", "2026-12-23T19:00"), activity(5, "judo", "2026-12-23T10:00")];
  later(11);
  await send("GET", "context");
  await settled();
  assert.deepEqual((await send("GET", "journal")).json.entries.map((e: { title: string }) => e.title), ["Session 5"]);
  assert.ok(await t.store.db.get("SELECT 1 FROM source_seen WHERE uid = 'measure-poids'"));
});

test("a copy made before 1.3 still knows what was erased", async () => {
  const table = gunzipSync(Buffer.from(await (await app.request("/api/export", { headers: { Authorization: `Bearer ${TOKEN}` } })).arrayBuffer()));
  const size = parseInt(table.toString("ascii", 124, 136), 8);
  const dump = JSON.parse(table.toString("utf8", 512, 512 + size));
  delete dump.source_seen;
  dump.garmin_seen = [{ uid: "garmin-measure-poids" }, { uid: "garmin-activity-4" }];
  const old = Buffer.from(JSON.stringify(dump));
  const header = Buffer.from(table.subarray(0, 512));
  header.write(`${old.length.toString(8).padStart(11, "0")}\0`, 124, "ascii");
  const other = await fakeStore();
  await restoreArchive(other.database, gzipSync(Buffer.concat([header, old, Buffer.alloc(1536 - (old.length % 512))])));
  assert.deepEqual((await other.store.db.all<{ uid: string }>("SELECT uid FROM source_seen ORDER BY uid")).map((r) => r.uid), ["garmin-activity-4", "measure-poids"]);
});

test("another source is one more connector: its activities and days come in beside the first", async () => {
  const other = {
    name: "paper", label: "Paper", key_page: "https://example.com",
    open: () => ({ effort: async () => null,
      check: async () => {},
      days: async () => [{ day: "2026-12-24", sources: { night: { values: [{ key: "sleep" as const, unit: "h", daily: "mean" as const, value: 6 }], text: "" } } }],
      async *activities() { yield [{ id: "x", kind: "curling", name: "", day: "2026-12-24", values: [], text: "Curling" }]; },
      read: async () => "nothing",
    }),
  };
  app = createApp(t.database, { token: TOKEN, password: PASSWORD }, { clock: () => t.clock.now, sources: { background: (w) => work.push(w), connectors: [other] } });
  assert.equal((await send("POST", "sources/paper", { key: "whatever-key" }, "person")).json.connected, true);
  await settled();
  assert.equal((await send("GET", "journal")).json.entries[0].title, "Curling");
  assert.equal((await stats(t.store, { name: "sommeil", agg: "last" })).value, 6);
  assert.equal((await send("POST", "sources/garmin", { key: KEY }, "person")).status, 404);
});

test("the watch says how the efforts of the check-up felt, and an easy one is set aside", async () => {
  await save(t.store, {
    person: { born: "1996-12-25", sex: "male", height: 180 }, measures: [{ name: "poids", unit: "kg", daily: "mean" }, { name: "masse grasse", unit: "%", daily: "mean" }, { name: "VO2 max", unit: "ml/kg/min", daily: "last" }],
    entries: [{ type: "bilan", title: "Bilan", measures: [{ name: "poids", value: 80 }, { name: "masse grasse", value: 15 }, { name: "VO2 max", value: 50 }] }],
  });
  const run = (id: number, start: string, distance: number, duration: number) => activity(id, "running", start, { distance, duration });
  g.activities = [run(1, "2026-10-03T09:00", 5000, 1200), run(2, "2026-10-10T09:00", 10000, 2552), run(3, "2026-10-17T09:00", 10000, 2500)];
  g.other = { "/activity-service/activity/3": { summaryDTO: { directWorkoutRpe: 50 } }, "/activity-service/activity/": { summaryDTO: { directWorkoutRpe: 90 } } };
  await connect();
  const { efforts } = (await staminaOf(t.store))!;
  assert.deepEqual(efforts.map((x) => [x.km, x.origin?.id, x.felt]), [[5, "1", 9], [10, "2", 9]]);
  g.calls.length = 0;
  later(20);
  await send("POST", "sources/sync", undefined, "person");
  await settled();
  assert.ok(!g.calls.some((c) => c.includes("/activity-service/")), "asked once");
});

test("an activity ticks the only session it can be, without the coach", async () => {
  const [session, long] = ["Course libre", "Sortie longue"];
  await save(t.store, {
    person: { name: "Alex" },
    program: { title: "P", sessions: [
      { title: session, type: "course à pied", days: [4], or_days: [5], optional: true }, { title: "Haut du corps", type: "musculation", days: [3] }, { title: long, type: "vélo", times: 1 },
    ] },
    planned: [1, 2].map((n) => ({ title: `Natation ${n}`, type: "natation", start: "2026-12-23", silence: "done" as const })),
  });
  g.activities = [
    activity(1, "running", "2026-12-24T07:00"), activity(2, "strength_training", "2026-12-23T18:00"), activity(3, "road_biking", "2026-12-22T18:00"),
    activity(4, "lap_swimming", "2026-12-23T12:00"), activity(5, "yoga", "2026-12-24T06:00"),
  ];
  await connect();
  const { week, this_week } = (await send("GET", "page")).json;
  const all = [...week.flatMap((d: { planned: object[] }) => d.planned), ...this_week] as { title: string; state: string; entry_id: number | null }[];
  assert.deepEqual(all.map((p) => [p.title, p.entry_id !== null]).sort(), [[session, true], ["Haut du corps", true], ["Natation 1", false], ["Natation 2", false], [long, true]].sort());

  const run = (await send("GET", "pending")).json.find((m: { text: string }) => /type running/.test(m.text)).id;
  await send("POST", "save", { messages: [run], entries: [{ type: "course à pied", title: "Boucle du lac", measures: [{ name: "durée", value: 60 }] }] });
  const kept = await t.store.db.get<{ title: string }>("SELECT p.title FROM entry e JOIN planned p ON p.id = e.planned_id WHERE e.title = 'Boucle du lac'");
  assert.equal(kept?.title, session, "what the coach writes answers the same session");
});

test("the host brings in what the watch has, without anyone opening the page", async () => {
  await connect();
  g.activities = [activity(1, "yoga", "2026-12-24T09:30")];
  later(180);
  await app.request("/api/remind");
  assert.equal((await send("GET", "journal")).json.entries.length, 1);
});
