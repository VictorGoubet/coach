import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { serve } from "@hono/node-server";
import { createApp } from "../src/server/api.ts";
import { JPEG, PASSWORD, TOKEN, fakeStore } from "./helpers.ts";

const SOURCE = join(import.meta.dirname, "..");
const servers: { close: () => void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function setup(garmin?: { fetch: typeof fetch }) {
  const fake = await fakeStore();
  const app = createApp(fake.database, { token: TOKEN, password: PASSWORD }, { clock: () => fake.clock.now, ...(garmin ? { garmin } : {}) });
  const url = await new Promise<string>((ready) => {
    const server = serve({ fetch: app.fetch, port: 0 }, (info: AddressInfo) => ready(`http://localhost:${info.port}`));
    servers.push(server);
  });
  const home = mkdtempSync(join(tmpdir(), "coach-session-"));
  for (const name of ["bin", "package.json"]) cpSync(join(SOURCE, name), join(home, name), { recursive: true });
  const env = { COACH_URL: url, COACH_TOKEN: TOKEN };
  const coach = (args: string[], input = "", overrides: Record<string, string> = {}) =>
    new Promise<{ code: number; out: string; err: string }>((done) => {
      const child = spawn(join(home, "bin/coach"), args, { env: { ...process.env, ...env, ...overrides } });
      let [out, err] = ["", ""];
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("close", (code) => done({ code: code!, out, err }));
      child.stdin.end(input);
    });
  const hook = (name: string, input: object, overrides?: Record<string, string>) =>
    coach(["hook", name], JSON.stringify({ session_id: "s1", ...input }), overrides);
  return { ...fake, app, coach, hook, home };
}
const DOWN = { COACH_URL: "http://localhost:9" };

test("a message is stored word for word before the coach answers, then must be handled", async () => {
  const { store, coach, hook } = await setup();
  const words = `J'ai fait "10 km" 💪\n$(whoami) \`ls\``;
  const { out } = await hook("prompt", { prompt: words });
  assert.match(out, /Nous sommes le jeudi 24 décembre 2026/);
  assert.match(out, /Message 1 enregistré/);
  assert.equal((await store.pending())[0]!.text, words);

  const blocked = JSON.parse((await hook("stop", { stop_hook_active: false })).out) as { decision: string; reason: string };
  assert.equal(blocked.decision, "block");
  assert.match(blocked.reason, /message 1 : J'ai fait/);
  assert.equal((await hook("stop", { stop_hook_active: true })).out, "", "asks only once");

  const saved = await coach(["save", "-"], JSON.stringify({ messages: [1], entries: [{ type: "course", title: "10 km d'été" }] }));
  assert.equal(saved.code, 0, saved.err);
  assert.equal((await hook("stop", { stop_hook_active: false })).out, "");
});

test("an outage loses nothing and is never hidden", async () => {
  const { store, hook } = await setup();
  assert.match((await hook("session-start", {}, DOWN)).out, /MÉMOIRE NON CHARGÉE.*injoignable/);
  assert.match((await hook("prompt", { prompt: "séance faite" }, DOWN)).out, /pas encore enregistré/);
  assert.match((await hook("prompt", { prompt: "et 8 h de sommeil" }, { COACH_TOKEN: "wrong" })).out, /pas encore enregistré/);
  const stopped = await hook("stop", { stop_hook_active: false }, DOWN);
  assert.deepEqual([stopped.code, stopped.out], [0, ""], "an outage never blocks the conversation");
  assert.equal((await store.pending()).length, 0);

  await hook("prompt", { prompt: "de retour" });
  assert.deepEqual((await store.pending()).map((m) => m.text), ["séance faite", "et 8 h de sommeil", "de retour"]);
  await hook("session-start", {});
  assert.equal((await store.pending()).length, 3);
});

test("a sleeping host, a damaged file or a killed hook lose no message", async () => {
  const { store, hook, home } = await setup();
  const asleep = createServer((_, response) => response.writeHead(404).end("Application not found"));
  servers.push(asleep);
  await new Promise<void>((ready) => asleep.listen(0, ready));
  const ASLEEP = { COACH_URL: `http://localhost:${(asleep.address() as AddressInfo).port}` };
  assert.match((await hook("prompt", { prompt: "mot A" }, ASLEEP)).out, /pas encore enregistré/);
  writeFileSync(join(home, ".coach/queue/0-broken.json"), `{"uid":"trunc`);

  const silent = createServer(() => {});
  servers.push(silent);
  await new Promise<void>((ready) => silent.listen(0, ready));
  const child = spawn(join(home, "bin/coach"), ["hook", "prompt"], {
    env: { ...process.env, COACH_URL: `http://localhost:${(silent.address() as AddressInfo).port}` },
  });
  child.stdin.end(JSON.stringify({ prompt: "mot B", session_id: "s1" }));
  const waiting = () => readdirSync(join(home, ".coach/queue")).filter((n) => n.endsWith(".json")).length;
  while (waiting() < 3) await new Promise((r) => setTimeout(r, 20));
  child.kill("SIGKILL");
  silent.closeAllConnections();

  const { out } = await hook("prompt", { prompt: "mot C" });
  assert.match(out, /refusé/, "the damaged file is reported");
  assert.deepEqual((await store.pending()).map((m) => m.text), ["mot A", "mot B", "mot C"]);
  assert.equal(waiting(), 0);
});

test("many waiting messages still fit in a hook", async () => {
  const { store, hook } = await setup();
  for (let i = 0; i < 60; i++) await store.addMessage({ uid: `earlier-${i}`, session: "s0", text: "é".repeat(500), at: "2026-12-20T08:00:00.000Z" });
  const { out } = await hook("prompt", { prompt: "[tâche planifiée] point", session_id: "s2" });
  assert.match(out, /60 message/);
  assert.ok(out.length < 10_000, String(out.length));
});

test("a scheduled run receives the waiting messages and adds none", async () => {
  const { store, hook } = await setup();
  await store.addMessage({ uid: "earlier-message", session: "s1", text: "poids 78", at: "2026-12-24T08:30:00.000Z" });
  await hook("prompt", { prompt: "message d'une discussion en cours", session_id: "s3" });
  const { out } = await hook("prompt", { prompt: "[tâche planifiée] point de la semaine", session_id: "s2" });
  assert.match(out, /poids 78/);
  assert.doesNotMatch(out, /discussion en cours/, "its own conversation is handling it");
  assert.equal((await store.pending()).length, 2);
});

test("both start hooks stay under Claude Code's limit", async () => {
  const { store, hook } = await setup();
  await store.save({ documents: Array.from({ length: 30 }, (_, i) => ({ kind: "k", title: `D${i}`, body: "é".repeat(4000), load: i % 2 ? "always" : "session" })) });
  for (const name of ["session-start", "session-more"]) {
    const { out } = await hook(name, {});
    assert.ok(out.length > 5000 && out.length < 10_000, `${name}: ${out.length}`);
  }
});

test("the tools speak MCP, show photos and return readable errors", async () => {
  const { store, coach, home } = await setup();
  writeFileSync(join(home, "p.jpg"), JPEG);
  const calls = [
    ["initialize", { protocolVersion: "2025-06-18", capabilities: {} }],
    ["tools/list", {}],
    ["tools/call", { name: "save", arguments: { entries: [{ type: "course", title: "10 km" }] } }],
    ["tools/call", { name: "save", arguments: { entries: [{ type: "course" }] } }],
    ["unknown", {}],
    ["tools/call", { name: "add_photo", arguments: { path: join(home, "p.jpg") } }],
  ].map(([method, params], id) => JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  const run = async (lines: string[]) =>
    new Map((await coach(["mcp"], `${lines.join("\n")}\n`)).out.trim().split("\n").map((l) => JSON.parse(l)).map((m) => [m.id, m.result]));
  const results = await run(["null", calls[0]!, `{"jsonrpc":"2.0","method":"notifications/initialized"}`, ...calls.slice(1)]);
  assert.equal(results.get(0).protocolVersion, "2025-06-18");
  assert.ok(results.get(1).tools.some((t: { name: string }) => t.name === "save"));
  assert.equal((await store.entries("2026-12-24", "2026-12-24")).length, 1);
  assert.equal(results.get(3).isError, true);
  assert.match(results.get(3).content[0].text, /entries\[0\]\.title/);
  const seen = await run([JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "see_photo", arguments: { id: 1 } } })]);
  assert.deepEqual(seen.get(9).content[0], { type: "image", data: Buffer.from(JPEG).toString("base64"), mimeType: "image/jpeg" });
});

test("photos travel both ways", async () => {
  const { coach, home } = await setup();
  writeFileSync(join(home, "p.jpg"), JPEG);
  const photo = { path: join(home, "p.jpg"), day: "2026-12-01", caption: "Face, matin" };
  assert.match((await coach(["add_photo", "-"], JSON.stringify(photo))).out, /"caption":"Face, matin"/);
  const { out } = await coach(["see_photo", "-"], `{"id":1}`);
  assert.deepEqual(new Uint8Array(readFileSync(out.trim())), JPEG);
});

test("mistakes come back readable, and the key never leaves over plain http", async () => {
  const { coach } = await setup();
  const wrong = await coach(["save", "-"], `{"entries":[{"type":"course"}]}`);
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /entries\[0\]\.title/);
  assert.match((await coach(["save", "-"], "{oups")).err, /JSON est illisible/);
  assert.match((await coach(["context"], "", { COACH_URL: "http://example.com" })).err, /https/);
  assert.match((await coach(["search", "-"], `{"query":"rien","from":"2026-01-01"}`)).out, /^\[\]/);
});

test("what the watch recorded is asked for before the coach stops, and read on demand", async () => {
  const climb = { activityId: 5, activityName: "Bloc", activityType: { typeKey: "bouldering" }, startTimeLocal: "2026-12-24 08:00:00", duration: 5400 };
  const answers = async (input: string, init: RequestInit) =>
    init.method === "POST" ? new Response("a.b.c") : input.includes("/activities?") ? Response.json([climb]) : new Response(null, { status: 204 });
  const { app, store, coach, hook } = await setup({ fetch: answers as unknown as typeof fetch });
  assert.match((await coach(["garmin", "-"], '{"what":"sleep"}')).err, /Aucune montre Garmin n'est connectée/);
  const login = await app.request("/api/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }) });
  await app.request("/api/garmin", { method: "POST", headers: { Cookie: login.headers.get("set-cookie")!.split(";")[0]!, "X-Coach": "1" }, body: '{"key":"a-long-enough-key"}' });

  assert.match((await hook("session-start", {})).out, /à ranger \(1\)[\s\S]*type bouldering/);
  assert.match(JSON.parse((await hook("stop", { stop_hook_active: false })).out).reason, /type bouldering/);
  const sync = JSON.parse((await coach(["garmin", "-"], '{"what":"sync"}')).out);
  assert.match(sync.activities_to_file[0].text, /duration : 5400 s \(90 min\)/);
  assert.equal(JSON.parse((await coach(["garmin", "-"], '{"what":"activities"}')).out).totals.bouldering.hours, 1.5);
  await store.save({ messages: [sync.activities_to_file[0].message], entries: [{ type: "séance", title: "Bloc" }] });
  assert.equal((await hook("stop", { stop_hook_active: false })).out, "");
});

test("a photo the host finds too big is refused in words, not reported as an outage", async () => {
  const host = createServer((request, response) => (request.resume(), response.writeHead(413).end("FUNCTION_PAYLOAD_TOO_LARGE")));
  servers.push(host);
  await new Promise<void>((ready) => host.listen(0, ready));
  const { coach, home } = await setup();
  writeFileSync(join(home, "photo.jpg"), JPEG);
  const { err } = await coach(["add_photo", "-"], JSON.stringify({ path: join(home, "photo.jpg") }), { COACH_URL: `http://localhost:${(host.address() as AddressInfo).port}` });
  assert.match(err, /trop lourd pour l'hébergeur/);
});

test("a session without the platform's address works on the code: no journal, no tools, and it says so", async () => {
  const { store, coach, hook, home } = await setup();
  const CODE = { COACH_URL: "" };
  assert.match((await hook("session-start", {}, CODE)).out, /SESSION DE DÉVELOPPEMENT.*rien n'est enregistré/);
  for (const name of ["session-more", "prompt", "stop", "pre-compact"])
    assert.deepEqual(await hook(name, { prompt: "corrige ce bouton" }, CODE), { code: 0, out: "", err: "" });
  assert.equal(existsSync(join(home, ".coach")), false);
  assert.equal((await store.pending()).length, 0);
  assert.deepEqual(JSON.parse((await coach(["mcp"], '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n', CODE)).out).result.tools, []);
});
