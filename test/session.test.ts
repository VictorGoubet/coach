import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { serve } from "@hono/node-server";
import { createApp } from "../src/server/http/api.ts";
import { save } from "../src/server/memory/save.ts";
import { JPEG, PASSWORD, TOKEN, fakeStore } from "./helpers.ts";

const SOURCE = join(import.meta.dirname, "..");
const servers: { close: () => void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function setup(sources?: { fetch: typeof fetch }) {
  const fake = await fakeStore();
  const app = createApp(fake.database, { token: TOKEN, password: PASSWORD }, { clock: () => fake.clock.now, ...(sources ? { sources } : {}) });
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
  return { ...fake, app, coach, hook, home, env: { ...process.env, ...env } };
}
const DOWN = { COACH_URL: "http://localhost:9" };

test("a message is stored word for word before the coach answers, then must be handled", async () => {
  const { store, coach, hook } = await setup();
  const words = `I've done "10 km" 💪\n$(whoami) \`ls\``;
  const { out } = await hook("prompt", { prompt: words });
  assert.match(out, /It is Thursday,? 24 December 2026/);
  assert.match(out, /Message 1 recorded/);
  assert.equal((await store.pending())[0]!.text, words);

  const blocked = JSON.parse((await hook("stop", { stop_hook_active: false })).out) as { decision: string; reason: string };
  assert.equal(blocked.decision, "block");
  assert.match(blocked.reason, /message 1: I've done/);
  assert.equal((await hook("stop", { stop_hook_active: true })).out, "", "asks only once");

  const saved = await coach(["save", "-"], JSON.stringify({ messages: [1], moments: [{ activity: "run", title: "10 km in July's heat" }] }));
  assert.equal(saved.code, 0, saved.err);
  assert.equal((await hook("stop", { stop_hook_active: false })).out, "");
});

test("an outage loses nothing and is never hidden", async () => {
  const { store, hook } = await setup();
  assert.match((await hook("session-start", {}, DOWN)).out, /MEMORY NOT LOADED.*unreachable/);
  assert.match((await hook("prompt", { prompt: "session done" }, DOWN)).out, /not recorded yet/);
  assert.match((await hook("prompt", { prompt: "and 8 h of sleep" }, { COACH_TOKEN: "wrong" })).out, /not recorded yet/);
  const stopped = await hook("stop", { stop_hook_active: false }, DOWN);
  assert.deepEqual([stopped.code, stopped.out], [0, ""], "an outage never blocks the conversation");
  assert.equal((await store.pending()).length, 0);

  await hook("prompt", { prompt: "back again" });
  assert.deepEqual((await store.pending()).map((m) => m.text), ["session done", "and 8 h of sleep", "back again"]);
  await hook("session-start", {});
  assert.equal((await store.pending()).length, 3);
});

test("a sleeping host, a damaged file or a killed hook lose no message", async () => {
  const { store, hook, home } = await setup();
  const asleep = createServer((_, response) => response.writeHead(404).end("Application not found"));
  servers.push(asleep);
  await new Promise<void>((ready) => asleep.listen(0, ready));
  const ASLEEP = { COACH_URL: `http://localhost:${(asleep.address() as AddressInfo).port}` };
  assert.match((await hook("prompt", { prompt: "word A" }, ASLEEP)).out, /not recorded yet/);
  writeFileSync(join(home, ".coach/queue/0-broken.json"), `{"uid":"trunc`);

  const silent = createServer(() => {});
  servers.push(silent);
  await new Promise<void>((ready) => silent.listen(0, ready));
  const child = spawn(join(home, "bin/coach"), ["hook", "prompt"], {
    env: { ...process.env, COACH_URL: `http://localhost:${(silent.address() as AddressInfo).port}` },
  });
  child.stdin.end(JSON.stringify({ prompt: "word B", session_id: "s1" }));
  const waiting = () => readdirSync(join(home, ".coach/queue")).filter((n) => n.endsWith(".json")).length;
  while (waiting() < 3) await new Promise((r) => setTimeout(r, 20));
  child.kill("SIGKILL");
  silent.closeAllConnections();

  const { out } = await hook("prompt", { prompt: "word C" });
  assert.match(out, /refused/, "the damaged file is reported");
  assert.deepEqual((await store.pending()).map((m) => m.text), ["word A", "word B", "word C"]);
  assert.equal(waiting(), 0);
});

test("many waiting messages still fit in a hook", async () => {
  const { store, hook } = await setup();
  for (let i = 0; i < 60; i++) await store.addMessage({ uid: `earlier-${i}`, session: "s0", text: "é".repeat(500), at: "2026-12-20T08:00:00.000Z" });
  const { out } = await hook("prompt", { prompt: "[scheduled task] check-in", session_id: "s2" });
  assert.match(out, /60 message/);
  assert.ok(out.length < 10_000, String(out.length));
});

test("a scheduled run receives the waiting messages and adds none", async () => {
  const { store, hook } = await setup();
  await store.addMessage({ uid: "earlier-message", session: "s1", text: "weight 78", at: "2026-12-24T08:30:00.000Z" });
  await hook("prompt", { prompt: "message of an open conversation", session_id: "s3" });
  const { out } = await hook("prompt", { prompt: "[scheduled task] weekly check-in", session_id: "s2" });
  assert.match(out, /weight 78/);
  assert.doesNotMatch(out, /open conversation/, "its own conversation is handling it");
  assert.equal((await store.pending()).length, 2);
});

test("both start hooks stay under Claude Code's limit", async () => {
  const { store, hook } = await setup();
  await save(store, { notes: Array.from({ length: 30 }, (_, i) => ({ topic: "k", title: `D${i}`, text: "é".repeat(4000), recall: i % 2 ? "always" : "session" })) });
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
    ["tools/call", { name: "save", arguments: { moments: [{ activity: "run", title: "10 km" }] } }],
    ["tools/call", { name: "save", arguments: { moments: [{ activity: "run", day: "tomorrow" }] } }],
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
  assert.match(results.get(3).content[0].text, /moments\[0\]\.day/);
  const seen = await run([JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "see_photo", arguments: { id: 1 } } })]);
  assert.deepEqual(seen.get(9).content[0], { type: "image", data: Buffer.from(JPEG).toString("base64"), mimeType: "image/jpeg" });
});

test("a session open while the tools are updated gets the new ones", async () => {
  const { home, env } = await setup();
  const file = join(home, "bin/tools.js");
  const child = spawn(join(home, "bin/coach"), ["mcp"], { env });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  const until = async (ready: () => boolean) => { while (!ready()) await new Promise((r) => setTimeout(r, 20)); };
  child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
  await until(() => out.includes('"id":1'));
  assert.ok(!out.includes("Freshly described"));
  writeFileSync(file, readFileSync(file, "utf8").replace("Searches", "Freshly described: searches"));
  await until(() => out.includes("notifications/tools/list_changed"));
  child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
  await until(() => out.includes('"id":2'));
  child.stdin.end();
  assert.match(out.split("\n").find((l) => l.includes('"id":2'))!, /Freshly described/);
});

test("a cloud session brings its copy up to date before it starts", async () => {
  const { home, hook } = await setup();
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
  const origin = mkdtempSync(join(tmpdir(), "coach-origin-"));
  git(home, "init", "-b", "main");
  git(home, "add", "bin", "package.json");
  git(home, "commit", "-m", "one");
  git(origin, "clone", home, ".");
  git(home, "remote", "add", "origin", origin);
  assert.doesNotMatch((await hook("session-start", {}, { CLAUDE_CODE_REMOTE: "true" })).out, /just been updated/);
  writeFileSync(join(origin, "new.txt"), "new");
  git(origin, "add", ".");
  git(origin, "commit", "-m", "two");
  assert.doesNotMatch((await hook("session-start", {})).out, /just been updated/, "never on someone's own computer");
  assert.match((await hook("session-start", {}, { CLAUDE_CODE_REMOTE: "true" })).out, /just been updated/);
  assert.ok(existsSync(join(home, "new.txt")));

  git(home, "switch", "-c", "session/of-the-day");
  writeFileSync(join(origin, "newer.txt"), "newer");
  git(origin, "add", ".");
  git(origin, "commit", "-m", "three");
  await hook("session-start", {}, { CLAUDE_CODE_REMOTE: "true" });
  const ask = (...args: string[]) => execFileSync("git", args, { cwd: home, encoding: "utf8" }).trim();
  assert.equal(ask("branch", "--show-current"), "main");
  assert.equal(ask("rev-list", "--count", "origin/main..HEAD"), "0", "nothing looks like work to push");
  assert.ok(existsSync(join(home, "newer.txt")));
});

test("photos travel both ways", async () => {
  const { coach, home } = await setup();
  writeFileSync(join(home, "p.jpg"), JPEG);
  const photo = { path: join(home, "p.jpg"), day: "2026-12-01", caption: "Front, morning" };
  assert.match((await coach(["add_photo", "-"], JSON.stringify(photo))).out, /"caption":"Front, morning"/);
  assert.match((await coach(["see_photo", "-"], `{"exercise":"zzz"}`)).out, /No picture comes close/);
  const { out } = await coach(["see_photo", "-"], `{"id":1}`);
  assert.deepEqual(new Uint8Array(readFileSync(out.trim())), JPEG);
});

test("mistakes come back readable, and the key never leaves over plain http", async () => {
  const { coach } = await setup();
  const wrong = await coach(["save", "-"], `{"moments":[{"activity":"run","day":"tomorrow"}]}`);
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /moments\[0\]\.day/);
  assert.match((await coach(["save", "-"], "{oops")).err, /JSON cannot be read/);
  assert.match((await coach(["context"], "", { COACH_URL: "http://example.com" })).err, /https/);
  assert.match((await coach(["search", "-"], `{"query":"nothing","from":"2026-01-01"}`)).out, /^\[\]/);
});

test("what the watch recorded is asked for before the coach stops, and read on demand", async () => {
  const climb = { activityId: 5, activityName: "Boulders", activityType: { typeKey: "bouldering" }, startTimeLocal: "2026-12-24 08:00:00", duration: 5400 };
  const answers = async (input: string, init: RequestInit) =>
    init.method === "POST" ? new Response("a.b.c") : input.includes("/activities?") ? Response.json([climb]) : new Response(null, { status: 204 });
  const { app, coach, hook } = await setup({ fetch: answers as unknown as typeof fetch });
  assert.match((await coach(["garmin", "-"], '{"what":"sleep"}')).err, /Garmin Connect is not connected/);
  const login = await app.request("/api/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }) });
  await app.request("/api/sources/garmin", { method: "POST", headers: { Cookie: login.headers.get("set-cookie")!.split(";")[0]!, "X-Coach": "1" }, body: '{"key":"a-long-enough-key"}' });

  assert.match((await hook("session-start", {})).out, /to look at \(1\)[\s\S]*type bouldering/);
  assert.match(JSON.parse((await hook("stop", { stop_hook_active: false })).out).reason, /type bouldering/);
  const sync = JSON.parse((await coach(["garmin", "-"], '{"what":"sync"}')).out);
  assert.match(sync.to_look_at[0].text, /duration: 5400 s \(90 min\)/);
  assert.equal(JSON.parse((await coach(["garmin", "-"], '{"what":"activities"}')).out).totals.bouldering.hours, 1.5);
  assert.equal((await coach(["save", "-"], JSON.stringify({ moments: [{ id: sync.to_look_at[0].moment, title: "Boulders, two by two" }] }))).code, 0);
  assert.equal((await hook("stop", { stop_hook_active: false })).out, "");
});

test("a photo the host finds too big is refused in words, not reported as an outage", async () => {
  const host = createServer((request, response) => (request.resume(), response.writeHead(413).end("FUNCTION_PAYLOAD_TOO_LARGE")));
  servers.push(host);
  await new Promise<void>((ready) => host.listen(0, ready));
  const { coach, home } = await setup();
  writeFileSync(join(home, "photo.jpg"), JPEG);
  const { err } = await coach(["add_photo", "-"], JSON.stringify({ path: join(home, "photo.jpg") }), { COACH_URL: `http://localhost:${(host.address() as AddressInfo).port}` });
  assert.match(err, /too large for the host/);
});

test("a session without the platform's address works on the code: no journal, no tools, and it says so", async () => {
  const { store, coach, hook, home } = await setup();
  const CODE = { COACH_URL: "" };
  assert.match((await hook("session-start", {}, CODE)).out, /DEVELOPMENT SESSION[\s\S]*nothing is recorded/);
  for (const name of ["session-more", "prompt", "stop", "pre-compact"])
    assert.deepEqual(await hook(name, { prompt: "fix this button" }, CODE), { code: 0, out: "", err: "" });
  assert.equal(existsSync(join(home, ".coach")), false);
  assert.equal((await store.pending()).length, 0);
  assert.deepEqual(JSON.parse((await coach(["mcp"], '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n', CODE)).out).result.tools, []);
});

test("every tool but the one that erases runs without asking", async () => {
  const { allow, ask } = JSON.parse(readFileSync(join(SOURCE, ".claude/settings.json"), "utf8")).permissions as Record<"allow" | "ask", string[]>;
  const { coach } = await setup();
  const { out } = await coach(["mcp"], `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`, { COACH_HOOKS: "1" });
  const tools = (JSON.parse(out) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
  const commands = (rules: string[]) => rules.flatMap((r) => r.match(/^Bash\(bin\/coach (\w+):\*\)$/)?.[1] ?? []).sort();
  assert.deepEqual(commands(allow), tools.filter((t) => t !== "forget").sort());
  assert.deepEqual(commands(ask), ["forget", "mcp"]);
  assert.ok(ask.includes("mcp__coach__forget") && !allow.includes("Bash(bin/coach:*)"));
});
