import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { restoreArchive } from "../src/server/data/archive.ts";
import { createApp } from "../src/server/http/api.ts";
import type { Credentials } from "../src/server/http/auth.ts";
import { forget } from "../src/server/memory/forget.ts";
import { JPEG, PASSWORD, TOKEN, fakeStore } from "./helpers.ts";

async function setup(credentials = { token: TOKEN, password: PASSWORD } as Credentials) {
  const fake = await fakeStore();
  const app = createApp(fake.database, credentials, { clock: () => fake.clock.now, clientHeader: "X-Client" });
  const bearer = { Authorization: `Bearer ${TOKEN}` };
  const post = (path: string, body: unknown, headers: Record<string, string> = bearer) =>
    app.request(path, { method: "POST", headers, body: body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body) });
  const login = async () => {
    const res = await post("/api/login", { password: PASSWORD }, {});
    return { Cookie: res.headers.get("set-cookie")!.split(";")[0]! };
  };
  return { ...fake, app, bearer, post, login };
}

test("nothing is readable or writable without a credential", async () => {
  const { app, store } = await setup();
  await store.addPhoto(JPEG);
  const paths = ["context", "pending", "measures", "person", "search", "show/entry/1", "documents", "photos", "photos/1/file", "page", "export"];
  for (const path of paths)
    for (const headers of [{}, { Authorization: "Bearer nope" }, { Cookie: "coach=nope" }] as Record<string, string>[])
      assert.equal((await app.request(`/api/${path}`, { headers })).status, 401, path);
  for (const path of ["messages", "save", "stats", "forget", "photos", "logout"])
    assert.equal((await app.request(`/api/${path}`, { method: "POST", body: "{}" })).status, 401, path);
});

test("a platform without real secrets lets nobody in", async () => {
  for (const credentials of [{ token: undefined, password: undefined }, { token: "", password: "" }, { token: "short", password: "short" }]) {
    const { app, post } = await setup(credentials);
    assert.equal((await app.request("/api/page", { headers: { Authorization: `Bearer ${credentials.token}` } })).status, 401);
    assert.equal((await post("/api/login", { password: credentials.password ?? "" }, {})).status, 401);
  }
});

test("a new password signs every browser out", async () => {
  const { database, clock, login } = await setup();
  const headers = await login();
  const later = createApp(database, { token: TOKEN, password: "another password" }, { clock: () => clock.now });
  assert.equal((await later.request("/api/page", { headers })).status, 401);
});

test("the page signs in with a cookie scripts cannot read, and needs its own header to write", async () => {
  const { app, post, login, store } = await setup();
  const res = await post("/api/login", { password: PASSWORD }, {});
  assert.match(res.headers.get("set-cookie")!, /HttpOnly.*Secure.*SameSite=Strict/);
  const cookie = await login();
  assert.equal((await app.request("/api/page", { headers: cookie })).status, 200);
  const doc = { documents: [{ kind: "goal", title: "Goal", body: "Run", load: "always" }] };
  assert.equal((await post("/api/save", doc, cookie)).status, 401);
  assert.equal((await post("/api/save", doc, { ...cookie, "X-Coach": "1" })).status, 200);
  assert.equal((await store.documents())[0]!.author, "person");
  await post("/api/logout", {}, { ...cookie, "X-Coach": "1" });
  assert.equal((await app.request("/api/page", { headers: cookie })).status, 401);
});

test("password guessing is stopped, then allowed again later", async () => {
  const { post, on } = await setup();
  for (let i = 0; i < 10; i++) assert.equal((await post("/api/login", { password: "x" }, {})).status, 401);
  assert.equal((await post("/api/login", { password: PASSWORD }, {})).status, 429);
  // Behind a proxy that names the client, a stranger does not lock the owner out.
  assert.equal((await post("/api/login", { password: PASSWORD }, { "X-Client": "owner" })).status, 200);
  on("2026-12-24", "09:16");
  assert.equal((await post("/api/login", { password: PASSWORD }, {})).status, 200);
});

test("password guesses sent all at once are stopped too", async () => {
  const { app: _, database, clock } = await setup();
  // Like a pool of connections: requests do not take turns.
  const shared = await database.use(async (db) => db);
  const app = createApp({ use: (work) => work(shared) }, { token: TOKEN, password: PASSWORD }, { clock: () => clock.now, clientHeader: "X-Client" });
  const guess = (password: string, client: string) => app.request("/api/login", { method: "POST", headers: { "X-Client": client }, body: JSON.stringify({ password }) });
  const answers = await Promise.all(Array.from({ length: 400 }, (_, i) => guess(`guess ${i}`, "stranger")));
  assert.ok(answers.filter((r) => r.status === 401).length <= 10);
  assert.equal((await guess(PASSWORD, "owner")).status, 200, "and the owner still gets in");
});

test("errors say what to fix", async () => {
  const { app, post, bearer } = await setup();
  const error = async (res: Response) => [res.status, ((await res.json()) as { error: string }).error] as const;
  const [status, message] = await error(await post("/api/save", { entries: [{ type: "run", title: "x", day: "tomorrow" }] }));
  assert.equal(status, 400);
  assert.match(message, /YYYY-MM-DD[\s\S]*entries\[0\]\.day/);
  assert.equal((await error(await app.request("/api/save", { method: "POST", headers: bearer, body: "{oops" })))[0], 400);
  assert.equal((await error(await app.request("/api/show/entry/12", { headers: bearer })))[0], 404);
});

test("photos: real images only, served back whole", async () => {
  const { app, post, bearer } = await setup();
  assert.equal((await post("/api/photos", new TextEncoder().encode("<html>"))).status, 415);
  const photo = (await (await post("/api/photos?day=2026-12-01&caption=Front", JPEG)).json()) as { id: number; day: string };
  assert.equal(photo.day, "2026-12-01");
  const file = await app.request(`/api/photos/${photo.id}/file`, { headers: bearer });
  assert.match(file.headers.get("Cache-Control")!, /^private, max-age/);
  assert.equal(file.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), JPEG);
});

test("a copy holds everything, reads with ordinary tools, and restores into an empty database", async () => {
  const { app, post, bearer, say, store, database, everything } = await setup();
  const planned = { title: "Run", type: "run", start: "2026-12-24", silence: "done", measures: [{ name: "distance", value: 10 }] };
  await post("/api/save", { person: { name: "Alex" }, measures: [{ name: "distance", unit: "km", daily: "sum", aliases: ["km"] }], planned: [planned] });
  await post("/api/save", { messages: [await say("my très first run")], entries: [{ type: "run", title: "10 km", planned_id: 1, data: { place: "canal" } }] });
  await post("/api/save", { entries: [{ type: "run", title: "11 km", replaces: 1 }] });
  await post("/api/photos", JPEG);
  await post("/api/backups", {});
  const download = async (query = "") => Buffer.from(await (await app.request(`/api/export${query}`, { headers: bearer })).arrayBuffer());
  const archive = await download();

  const file = join(mkdtempSync(join(tmpdir(), "coach-")), "copy.tar.gz");
  writeFileSync(file, archive);
  assert.match(execFileSync("tar", ["-tzf", file]).toString(), /^coach\.json\nphotos\/1\.jpeg\n$/);
  assert.match(execFileSync("tar", ["-xzOf", file, "coach.json"]).toString(), /my très first run/);

  await assert.rejects(restoreArchive(database, archive), /already holds data/);
  const before = await everything();
  const empty = await fakeStore();
  assert.deepEqual(await restoreArchive(empty.database, archive), { entries: 2, photos: 1 });
  const kept = (text: string) => text.split("\n").filter((row) => !/^\([0-9a-f]{64},/.test(row)).sort();
  assert.deepEqual(kept(await everything()), kept(before));
  assert.deepEqual((await store.search({ query: "tres" })).map((h) => h.id), [1]);
  assert.equal((await empty.store.addMessage({ uid: "after-restore", session: "s", text: "what comes next" })).id, 2, "numbering goes on");

  const partial = await download("?photos=0");
  const light = await fakeStore();
  assert.deepEqual(await restoreArchive(light.database, partial), { entries: 2, photos: 0 });
});

test("the page keeps working when a view can no longer be drawn", async () => {
  const { app, post, bearer, store } = await setup();
  await post("/api/save", {
    measures: [{ name: "weight", unit: "kg", daily: "mean" }],
    views: [
      { spec: { type: "line", title: "Weight", name: "weight", agg: "mean", by: "week", days: 84 } },
      { spec: { type: "text", title: "Direction", body: "We keep the volume." } },
    ],
  });
  await forget(store, { measures: [(await store.measures())[0]!.id] });
  const data = (await (await app.request("/api/page", { headers: bearer })).json()) as { views: { type: string }[] };
  const figures = (await (await app.request("/api/evolution", { headers: bearer })).json()) as typeof data;
  assert.deepEqual([figures.views.map((v) => v.type), data.views.map((v) => v.type)], [["error"], ["text"]]);
});
